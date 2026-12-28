#!/usr/bin/env node

import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_PACKAGE_PATH = path.join(ROOT_DIR, 'package.json');
const MOBILE_PACKAGE_PATH = path.join(ROOT_DIR, 'apps/mobile/package.json');
const DESKTOP_PACKAGE_PATH = path.join(ROOT_DIR, 'apps/desktop/package.json');
const APP_CONFIG_PATH = path.join(ROOT_DIR, 'apps/mobile/app.json');
const ANDROID_MANIFEST_PATH = path.join(ROOT_DIR, 'release/latest.json');
const DESKTOP_MANIFEST_PATH = path.join(ROOT_DIR, 'release/latest-desktop.json');
const RELEASE_TARGETS = new Set(['all', 'android', 'desktop']);

await main().catch((cause) => {
  console.error(`发布准备失败：${cause instanceof Error ? cause.message : String(cause)}`);
  process.exitCode = 1;
});

async function main() {
  if (process.argv.includes('--plan')) {
    await printReleasePlan();
    return;
  }
  if (process.argv.includes('--ci')) {
    await prepareForCi();
    return;
  }
  await prepareInteractiveRelease();
}

async function readReleaseState() {
  const appConfig = await readJson(APP_CONFIG_PATH);
  const desktopPackage = await readJson(DESKTOP_PACKAGE_PATH);
  return {
    appConfig,
    desktopPackage,
    androidVersion: validateVersion(appConfig.expo.version),
    desktopVersion: validateVersion(desktopPackage.version),
    buildCode: validateBuildCode(appConfig.expo.android.versionCode),
  };
}

function validateTarget(value) {
  const target = String(value ?? '').trim() || 'all';
  if (!RELEASE_TARGETS.has(target)) throw new Error(`发布目标无效：${value}（可选 all/android/desktop）`);
  return target;
}

function includesAndroid(target) {
  return target === 'all' || target === 'android';
}

function includesDesktop(target) {
  return target === 'all' || target === 'desktop';
}

function releaseTags(target, androidVersion, desktopVersion) {
  return {
    android: includesAndroid(target) ? `android-v${androidVersion}` : '',
    desktop: includesDesktop(target) ? `desktop-v${desktopVersion}` : '',
  };
}

function releaseCommitMessage(target, androidVersion, desktopVersion) {
  if (target === 'android') return `feat(android): v${androidVersion}`;
  if (target === 'desktop') return `feat(desktop): v${desktopVersion}`;
  return androidVersion === desktopVersion
    ? `feat: v${androidVersion}`
    : `feat: v${androidVersion} / v${desktopVersion}`;
}

function assertRequestedVersion(target, state, requestedVersion) {
  if (!requestedVersion) return;
  const version = validateVersion(requestedVersion);
  if (includesAndroid(target) && version !== state.androidVersion) {
    throw new Error(`发布版本 ${version} 与 Android app.json 的 ${state.androidVersion} 不一致`);
  }
  if (includesDesktop(target) && version !== state.desktopVersion) {
    throw new Error(`发布版本 ${version} 与桌面 package.json 的 ${state.desktopVersion} 不一致`);
  }
}

function parseReleaseCommitMessage(message) {
  const trimmed = message.trim();
  const allMatch = /^feat: v(\d+\.\d+\.\d+) \/ v(\d+\.\d+\.\d+)$/u.exec(trimmed);
  if (allMatch) {
    return { target: 'all', androidVersion: allMatch[1], desktopVersion: allMatch[2] };
  }
  const match = /^feat(?:\((android|desktop)\))?: v(\d+\.\d+\.\d+)$/u.exec(trimmed);
  if (!match) return null;
  if (!match[1]) return { target: 'all', androidVersion: match[2], desktopVersion: match[2] };
  return match[1] === 'android'
    ? { target: 'android', androidVersion: match[2] }
    : { target: 'desktop', desktopVersion: match[2] };
}

function assertRequestedPushVersions(state, parsed) {
  if (parsed.androidVersion && parsed.androidVersion !== state.androidVersion) {
    throw new Error(`发布版本 ${parsed.androidVersion} 与 Android app.json 的 ${state.androidVersion} 不一致`);
  }
  if (parsed.desktopVersion && parsed.desktopVersion !== state.desktopVersion) {
    throw new Error(`发布版本 ${parsed.desktopVersion} 与桌面 package.json 的 ${state.desktopVersion} 不一致`);
  }
}

async function printReleasePlan() {
  const state = await readReleaseState();
  let target;
  if (process.env.GITHUB_EVENT_NAME === 'push') {
    const parsed = parseReleaseCommitMessage(gitOutput(['log', '-1', '--pretty=%s']));
    if (!parsed) throw new Error('Push 发布提交标题必须匹配 feat: vX.Y.Z、feat: vA / vD、feat(android): vX.Y.Z 或 feat(desktop): vX.Y.Z');
    target = parsed.target;
    assertRequestedPushVersions(state, parsed);
  } else {
    target = validateTarget(process.env.INPUT_TARGET);
    assertRequestedVersion(target, state, process.env.INPUT_VERSION?.trim() || '');
  }
  const tags = releaseTags(target, state.androidVersion, state.desktopVersion);
  const tag = tags.android && tags.desktop ? '' : tags.android || tags.desktop;
  console.log([
    `target=${target}`,
    `android_tag=${tags.android}`,
    `desktop_tag=${tags.desktop}`,
    `tag=${tag}`,
    `android_version=${state.androidVersion}`,
    `desktop_version=${state.desktopVersion}`,
    `android_build_code=${state.buildCode}`,
  ].join('\n'));
}

async function selectReleaseTarget() {
  // --plan/--ci 在未安装依赖的 CI job 中运行，因此仅在交互式发布时加载交互库。
  const { cancel, isCancel, select } = await import('@clack/prompts');
  const target = await select({
    message: '选择发布目标',
    options: [
      { value: 'all', label: 'all', hint: '同时发布 Android 与桌面' },
      { value: 'android', label: 'android', hint: '仅发布 Android' },
      { value: 'desktop', label: 'desktop', hint: '仅发布桌面' },
    ],
    initialValue: 'all',
  });
  if (isCancel(target)) {
    cancel('已取消，未修改文件。');
    return null;
  }
  return validateTarget(target);
}

async function prepareInteractiveRelease() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('交互式发布需要在终端中运行');
  ensureCleanWorktree();
  ensureReleaseBranch();

  const state = await readReleaseState();
  const target = await selectReleaseTarget();
  if (!target) return;
  const terminal = createInterface({ input: process.stdin, output: process.stdout });

  try {
    let nextAndroidVersion = state.androidVersion;
    let nextDesktopVersion = state.desktopVersion;
    if (includesAndroid(target)) {
      nextAndroidVersion = await promptVersion(terminal, 'Android 版本号', state.androidVersion);
    }
    if (includesDesktop(target)) {
      nextDesktopVersion = await promptVersion(terminal, '桌面端版本号', state.desktopVersion);
    }
    const tags = releaseTags(target, nextAndroidVersion, nextDesktopVersion);
    if (tags.android) ensureTagDoesNotExist(tags.android);
    if (tags.desktop) ensureTagDoesNotExist(tags.desktop);

    const androidReleaseNotes = includesAndroid(target)
      ? await readMultilineInput(terminal, target === 'all' ? 'Android 更新详情' : '更新详情')
      : '';
    const desktopReleaseNotes = includesDesktop(target)
      ? await readMultilineInput(terminal, target === 'all' ? '桌面端更新详情' : '更新详情')
      : '';
    const buildCode = includesAndroid(target) ? state.buildCode + 1 : state.buildCode;
    const commitMessage = releaseCommitMessage(target, nextAndroidVersion, nextDesktopVersion);
    const summary = [
      `目标：${target}`,
      ...(includesAndroid(target) ? [`Android 版本：${state.androidVersion} -> ${nextAndroidVersion}`] : []),
      ...(includesDesktop(target) ? [`桌面端版本：${state.desktopVersion} -> ${nextDesktopVersion}`] : []),
      ...(includesAndroid(target) ? [`Android 构建号：${state.buildCode} -> ${buildCode}`] : []),
      ...(includesAndroid(target) ? [`Android 更新详情：${androidReleaseNotes || '无'}`] : []),
      ...(includesDesktop(target) ? [`桌面端更新详情：${desktopReleaseNotes || '无'}`] : []),
      `提交：${commitMessage}`,
    ].join('\n');
    console.log(`\n${summary}\n`);

    const confirmed = (await terminal.question('确认创建发布提交？[y/N]：')).trim().toLowerCase();
    if (confirmed !== 'y' && confirmed !== 'yes') {
      console.log('已取消，未修改文件。');
      return;
    }

    const rootPackage = await readJson(ROOT_PACKAGE_PATH);
    const mobilePackage = await readJson(MOBILE_PACKAGE_PATH);
    const desktopPackage = await readJson(DESKTOP_PACKAGE_PATH);
    const repository = resolveGitHubRepository();

    rootPackage.version = target === 'all'
      ? maxVersion(nextAndroidVersion, nextDesktopVersion)
      : target === 'desktop'
        ? nextDesktopVersion
        : nextAndroidVersion;
    if (includesAndroid(target)) {
      mobilePackage.version = nextAndroidVersion;
      state.appConfig.expo.version = nextAndroidVersion;
      state.appConfig.expo.android.versionCode = buildCode;
      state.appConfig.expo.ios.buildNumber = String(buildCode);
    }
    if (includesDesktop(target)) desktopPackage.version = nextDesktopVersion;

    await writeJson(ROOT_PACKAGE_PATH, rootPackage);
    if (includesAndroid(target)) {
      await writeJson(MOBILE_PACKAGE_PATH, mobilePackage);
      await writeJson(APP_CONFIG_PATH, state.appConfig);
      await writeAndroidManifest({
        buildCode,
        releaseNotes: androidReleaseNotes,
        repository,
        tag: tags.android,
        version: nextAndroidVersion,
      });
    }
    if (includesDesktop(target)) {
      await writeJson(DESKTOP_PACKAGE_PATH, desktopPackage);
      await writeDesktopManifest({
        releaseNotes: desktopReleaseNotes,
        repository,
        tag: tags.desktop,
        version: nextDesktopVersion,
      });
    }

    const stagedFiles = ['package.json'];
    if (includesAndroid(target)) stagedFiles.push('apps/mobile/package.json', 'apps/mobile/app.json', 'release/latest.json');
    if (includesDesktop(target)) stagedFiles.push('apps/desktop/package.json', 'release/latest-desktop.json');
    runGit(['add', ...stagedFiles]);
    runGit(['commit', '-m', commitMessage]);
    console.log(`\n发布提交已创建。推送后将触发 CI：git push origin ${currentBranch()}`);
  } finally {
    terminal.close();
  }
}

async function prepareForCi() {
  const target = validateTarget(process.env.RELEASE_TARGET);
  const state = await readReleaseState();
  assertRequestedVersion(target, state, process.env.RELEASE_VERSION?.trim());
  const tags = releaseTags(target, state.androidVersion, state.desktopVersion);
  const repository = process.env.GITHUB_REPOSITORY?.trim() || resolveGitHubRepository();
  const explicitNotes = normalizeReleaseNotes(process.env.RELEASE_NOTES || '');

  if (includesAndroid(target)) {
    const existing = await readExistingManifest(ANDROID_MANIFEST_PATH);
    const releaseNotes = explicitNotes || (existing?.versionName === state.androidVersion ? normalizeReleaseNotes(existing.releaseNotes || '') : '');
    await writeAndroidManifest({
      buildCode: state.buildCode,
      releaseNotes,
      repository,
      tag: tags.android,
      version: state.androidVersion,
    });
  }
  if (includesDesktop(target)) {
    const existing = await readExistingManifest(DESKTOP_MANIFEST_PATH);
    const releaseNotes = explicitNotes || (existing?.versionName === state.desktopVersion ? normalizeReleaseNotes(existing.releaseNotes || '') : '');
    await writeDesktopManifest({
      releaseNotes,
      repository,
      tag: tags.desktop,
      version: state.desktopVersion,
    });
  }

  if (process.env.GITHUB_OUTPUT) {
    const tag = tags.android && tags.desktop ? '' : tags.android || tags.desktop;
    await appendFile(process.env.GITHUB_OUTPUT, [
      `target=${target}`,
      `android_tag=${tags.android}`,
      `desktop_tag=${tags.desktop}`,
      `tag=${tag}`,
      `android_version=${state.androidVersion}`,
      `desktop_version=${state.desktopVersion}`,
      `version=${target === 'desktop' ? state.desktopVersion : state.androidVersion}`,
      `apk_name=still-alive-pro-v${state.androidVersion}.apk`,
      '',
    ].join('\n'));
  }
  const tagSummary = tags.android && tags.desktop ? `${tags.android} / ${tags.desktop}` : tags.android || tags.desktop;
  console.log(`已准备 ${tagSummary}（target=${target}）的更新清单`);
}

async function writeAndroidManifest({ buildCode, releaseNotes, repository, tag, version }) {
  const apkName = `still-alive-pro-v${version}.apk`;
  const manifest = {
    versionCode: buildCode,
    versionName: version,
    apkUrl: `https://github.com/${repository}/releases/download/${tag}/${apkName}`,
  };
  const normalizedReleaseNotes = normalizeReleaseNotes(releaseNotes);
  if (normalizedReleaseNotes) manifest.releaseNotes = normalizedReleaseNotes;
  await writeJson(ANDROID_MANIFEST_PATH, manifest);
}

async function writeDesktopManifest({ releaseNotes, repository, tag, version }) {
  const manifest = {
    versionName: version,
    releaseUrl: `https://github.com/${repository}/releases/tag/${tag}`,
    downloads: {
      'darwin-arm64': `https://github.com/${repository}/releases/download/${tag}/StillAlive-${version}-mac-arm64.dmg`,
      'darwin-x64': `https://github.com/${repository}/releases/download/${tag}/StillAlive-${version}-mac-x64.dmg`,
      'win32-x64': `https://github.com/${repository}/releases/download/${tag}/StillAlive-${version}-win-x64.exe`,
      'linux-x64': `https://github.com/${repository}/releases/download/${tag}/StillAlive-${version}-linux-x64.AppImage`,
      'linux-x64-deb': `https://github.com/${repository}/releases/download/${tag}/StillAlive-${version}-linux-x64.deb`,
    },
  };
  const normalizedReleaseNotes = normalizeReleaseNotes(releaseNotes);
  if (normalizedReleaseNotes) manifest.releaseNotes = normalizedReleaseNotes;
  await writeJson(DESKTOP_MANIFEST_PATH, manifest);
}

async function readMultilineInput(terminal, label = '更新详情') {
  console.log(`${label}（支持多行，单独输入 . 结束；直接输入 . 可留空）：`);
  const lines = [];
  while (true) {
    const line = await terminal.question(lines.length ? '  ' : '> ');
    if (line.trim() === '.' || (!lines.length && !line.trim())) break;
    lines.push(line);
  }
  return normalizeReleaseNotes(lines.join('\n'));
}

async function promptVersion(terminal, label, currentVersion) {
  const defaultVersion = incrementPatch(currentVersion);
  const versionInput = (await terminal.question(`${label} [${defaultVersion}]：`)).trim();
  const version = validateVersion(versionInput || defaultVersion);
  assertVersionGreater(version, currentVersion);
  return version;
}

function normalizeReleaseNotes(value) {
  return String(value ?? '')
    .replaceAll('\\r\\n', '\n')
    .replaceAll('\\n', '\n')
    .replace(/\r\n?/g, '\n')
    .trim();
}

async function readExistingManifest(manifestPath) {
  try {
    return await readJson(manifestPath);
  } catch (cause) {
    if (cause && typeof cause === 'object' && cause.code === 'ENOENT') return null;
    throw cause;
  }
}

function ensureCleanWorktree() {
  if (gitOutput(['status', '--porcelain'])) throw new Error('工作树存在未提交修改，请先提交或暂存后再发布');
}

function ensureReleaseBranch() {
  const branch = currentBranch();
  if (branch !== 'master') throw new Error(`发布提交只能在 master 分支创建，当前分支为 ${branch || 'detached HEAD'}`);
}

function ensureTagDoesNotExist(tag) {
  const result = spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { cwd: ROOT_DIR, stdio: 'ignore' });
  if (result.status === 0) throw new Error(`本地标签 ${tag} 已存在`);
  if (result.status !== 1) throw new Error(`无法检查本地标签 ${tag}`);
}

function resolveGitHubRepository() {
  const remote = gitOutput(['remote', 'get-url', 'origin']);
  const match = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(remote);
  if (!match) throw new Error('origin 不是可识别的 GitHub 仓库地址');
  return match[1];
}

function currentBranch() {
  return gitOutput(['branch', '--show-current']);
}

function runGit(args) {
  const result = spawnSync('git', args, { cwd: ROOT_DIR, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`git ${args[0]} 执行失败`);
}

function gitOutput(args) {
  return execFileSync('git', args, { cwd: ROOT_DIR, encoding: 'utf8' }).trim();
}

function validateVersion(value) {
  const version = String(value).trim().replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`版本号无效：${value}`);
  return version;
}

function validateBuildCode(value) {
  if (!Number.isInteger(value) || value < 1) throw new Error(`Android versionCode 无效：${value}`);
  return value;
}

function incrementPatch(version) {
  const [major, minor, patch] = version.split('.').map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

function compareVersions(left, right) {
  const leftParts = left.split('.').map(Number);
  const rightParts = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] > rightParts[index]) return 1;
    if (leftParts[index] < rightParts[index]) return -1;
  }
  return 0;
}

function maxVersion(left, right) {
  return compareVersions(left, right) >= 0 ? left : right;
}

function assertVersionGreater(next, current) {
  if (compareVersions(next, current) > 0) return;
  throw new Error(`新版本 ${next} 必须高于当前版本 ${current}`);
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

async function writeJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}
