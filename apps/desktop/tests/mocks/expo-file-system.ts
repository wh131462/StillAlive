export class Directory {
  exists = false;
  uri = '';
  constructor(..._parts: unknown[]) {}
  create() {}
  delete() {}
}
export class File {
  exists = false;
  size = 0;
  uri = '';
  constructor(..._parts: unknown[]) {}
  create() {}
  delete() {}
  write() {}
  copy() {}
  textSync() { return ''; }
}
export const FileMode = {};
export const Paths = { document: 'file:///doc', cache: 'file:///cache' };
