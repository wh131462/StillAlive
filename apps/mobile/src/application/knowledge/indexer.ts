import type { StillAliveRepository } from '../../infrastructure/database/repository-contract';
import { buildAggregateChunks, buildKnowledgeSources } from '../../features/ai/domain/chunker';
import { buildDeterministicAggregates } from '../../features/ai/domain/aggregates';
import { hashText } from '../../features/ai/domain/knowledge-types';
import type { KnowledgeDataInput } from '../../features/ai/domain/knowledge-types';

export const KNOWLEDGE_INDEX_VERSION = 'knowledge-v2';
const BATCH_SIZE = 25;

export interface KnowledgeIndexResult {
  indexed: number;
  deleted: number;
  chunks: number;
  aggregates: number;
  durationMs: number;
}

export async function ensureKnowledgeIndex(input: {
  repository: StillAliveRepository;
  data: KnowledgeDataInput;
  force?: boolean;
  onProgress?: (indexed: number, total: number) => void;
}): Promise<KnowledgeIndexResult> {
  const startedAt = Date.now();
  const now = new Date().toISOString();
  const [existingSources, indexVersion, lastIndexedAt, storedFingerprint] = await Promise.all([
    input.repository.listKnowledgeSources(),
    input.repository.getKnowledgeState('index_version'),
    input.repository.getKnowledgeState('last_indexed_at'),
    input.repository.getKnowledgeState('data_fingerprint'),
  ]);
  const force = Boolean(input.force) || indexVersion !== KNOWLEDGE_INDEX_VERSION || (!existingSources.length && !lastIndexedAt && hasAnyData(input.data));
  // 每次提问都会走这里：数据没变就直接返回，不再重建全部 chunks。索引被清空但状态还在时要重建，所以要求 sources 非空。
  const fingerprint = dataFingerprint(input.data);
  if (!force && fingerprint === storedFingerprint && existingSources.length) {
    return { indexed: 0, deleted: 0, chunks: 0, aggregates: 0, durationMs: Date.now() - startedAt };
  }
  const existingByKey = new Map(existingSources.map((source) => [`${source.sourceKind}:${source.sourceId}`, source]));

  const aggregates = buildDeterministicAggregates(input.data, now);
  const bundles = [...buildKnowledgeSources(input.data, now), ...buildAggregateChunks(aggregates, now)];
  const currentKeys = new Set(bundles.map((bundle) => `${bundle.sourceKind}:${bundle.sourceId}`));
  const missing = existingSources
    .filter((source) => !currentKeys.has(`${source.sourceKind}:${source.sourceId}`))
    .map((source) => ({ sourceKind: source.sourceKind, sourceId: source.sourceId }));
  if (missing.length) await input.repository.deleteKnowledgeSources(missing);

  const changed = bundles.filter((bundle) => {
    if (force) return true;
    const existing = existingByKey.get(`${bundle.sourceKind}:${bundle.sourceId}`);
    return !existing || existing.contentHash !== bundle.contentHash;
  });

  let indexed = 0;
  let chunkCount = 0;
  for (let start = 0; start < changed.length; start += BATCH_SIZE) {
    const batch = changed.slice(start, start + BATCH_SIZE);
    await input.repository.replaceKnowledgeSources(batch.map((bundle) => ({
      sourceKind: bundle.sourceKind,
      sourceId: bundle.sourceId,
      contentHash: bundle.contentHash,
      indexedAt: now,
      chunks: bundle.chunks,
    })));
    indexed += batch.length;
    chunkCount += batch.reduce((sum, bundle) => sum + bundle.chunks.length, 0);
    input.onProgress?.(indexed, changed.length);
    await yieldToUi();
  }

  if (aggregates.length) await input.repository.saveKnowledgeAggregates(aggregates);
  await input.repository.setKnowledgeState('index_version', KNOWLEDGE_INDEX_VERSION);
  await input.repository.setKnowledgeState('last_indexed_at', now);
  await input.repository.setKnowledgeState('data_fingerprint', fingerprint);
  await input.repository.setKnowledgeState('aggregate_count', String(aggregates.length));

  return {
    indexed,
    deleted: missing.length,
    chunks: chunkCount,
    aggregates: aggregates.length,
    durationMs: Date.now() - startedAt,
  };
}

export function buildKnowledgeData(input: {
  posts: KnowledgeDataInput['posts'];
  people: KnowledgeDataInput['people'];
  personEvents: KnowledgeDataInput['personEvents'];
  postPersons: Array<{ postId: string; personId: string }>;
  personTags: KnowledgeDataInput['personTags'];
  bookExcerpts: KnowledgeDataInput['bookExcerpts'];
  books: KnowledgeDataInput['books'];
  ledgerTransactions: KnowledgeDataInput['ledgerTransactions'];
  checkIns: KnowledgeDataInput['checkIns'];
  musicTracks: KnowledgeDataInput['musicTracks'];
  musicCollectionEntries: KnowledgeDataInput['musicCollectionEntries'];
  personBooks: KnowledgeDataInput['personBooks'];
  self: KnowledgeDataInput['self'];
  today: KnowledgeDataInput['today'];
}): KnowledgeDataInput {
  return {
    posts: input.posts,
    people: input.people,
    personEvents: input.personEvents,
    postPersons: input.postPersons,
    personTags: input.personTags,
    bookExcerpts: input.bookExcerpts,
    books: input.books,
    ledgerTransactions: input.ledgerTransactions,
    checkIns: input.checkIns,
    musicTracks: input.musicTracks,
    musicCollectionEntries: input.musicCollectionEntries,
    personBooks: input.personBooks,
    self: input.self,
    today: input.today,
  };
}

function hasAnyData(data: KnowledgeDataInput): boolean {
  return data.posts.length > 0 || data.people.length > 0 || data.bookExcerpts.length > 0 || data.ledgerTransactions.length > 0 || data.musicTracks.length > 0;
}

/**
 * 只覆盖「会影响 chunks 内容」的字段。挑字段而不是塞整个 data：
 * 摘抄没有 updatedAt，只能按正文算；今天的日期每天变，和索引无关，故意不进来。
 */
function dataFingerprint(data: KnowledgeDataInput): string {
  const parts: string[] = [`self:${data.self.name}:${data.self.birthday ? JSON.stringify(data.self.birthday) : ''}`];
  for (const post of data.posts) {
    parts.push(`post:${post.id}:${post.updatedAt}:${post.dayKey}:${post.locationName ?? ''}:${post.comments.map((comment) => `${comment.id}:${comment.updatedAt}`).join('|')}`);
  }
  for (const relation of data.postPersons) parts.push(`post-person:${relation.postId}:${relation.personId}`);
  for (const person of data.people) parts.push(`person:${person.id}:${person.updatedAt}`);
  for (const tag of data.personTags) parts.push(`tag:${tag.personId}:${tag.kind}:${tag.value}`);
  for (const event of data.personEvents) parts.push(`event:${event.id}:${event.updatedAt}`);
  for (const excerpt of data.bookExcerpts) parts.push(`excerpt:${excerpt.id}:${excerpt.bookId ?? ''}:${excerpt.bookTitle ?? ''}:${excerpt.chapterTitle ?? ''}:${hashText(`${excerpt.text}\n${excerpt.note ?? ''}`)}`);
  for (const book of data.books) parts.push(`book:${book.id}:${book.updatedAt}`);
  for (const transaction of data.ledgerTransactions) parts.push(`ledger:${transaction.id}:${transaction.updatedAt}`);
  for (const checkIn of data.checkIns) parts.push(`checkin:${checkIn.id}:${checkIn.dayKey}:${checkIn.city ?? ''}`);
  for (const track of data.musicTracks) parts.push(`music:${track.id}:${track.updatedAt}:${track.playCount}`);
  for (const entry of data.musicCollectionEntries) parts.push(`collection:${entry.trackId}:${entry.targetType}:${entry.targetId ?? ''}`);
  for (const entry of data.personBooks) parts.push(`person-book:${entry.personId}:${entry.bookId}`);
  return hashText(parts.join('\n'));
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

