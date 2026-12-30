import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultStrategy, applyStrategyAction, validateStrategy } from '../lib/strategy.mjs';
import { Store } from '../lib/store.mjs';

function apply(strategy, action, fields = {}) {
  return applyStrategyAction(strategy, { action, revision: strategy.revision, ...fields });
}

test('strategy tree supports create, edit, reparent, delete and undo snapshot', () => {
  const tree = defaultStrategy();
  const lineA = apply(tree, 'create', { parentId: tree.id, values: { title: 'Tuyến A' } }).nodeId;
  const lineB = apply(tree, 'create', { parentId: tree.id, values: { title: 'Tuyến B' } }).nodeId;
  const angle = apply(tree, 'create', { parentId: lineA, values: { title: 'Angle A1', message: 'Fact cần giữ' } }).nodeId;
  const branch = apply(tree, 'create', { parentId: angle, values: { title: 'Nhánh A1.1' } }).nodeId;
  assert.equal(tree.children[0].children[0].children[0].id, branch);

  apply(tree, 'update', { id: angle, parentId: lineB, values: { title: 'Angle đã chuyển', status: 'ready' } });
  assert.equal(tree.children[0].children.length, 0);
  assert.equal(tree.children[1].children[0].title, 'Angle đã chuyển');
  assert.equal(tree.children[1].children[0].status, 'ready');

  const beforeDelete = structuredClone(tree);
  apply(tree, 'delete', { id: angle });
  assert.equal(tree.children[1].children.length, 0);
  apply(tree, 'replace', { root: beforeDelete });
  assert.equal(tree.children[1].children[0].children[0].title, 'Nhánh A1.1');
  assert.ok(tree.revision > beforeDelete.revision);
  assert.doesNotThrow(() => validateStrategy(tree));
});

test('strategy rejects stale revisions, invalid hierarchy and cycles', () => {
  const tree = defaultStrategy();
  const originalRevision = tree.revision;
  const line = apply(tree, 'create', { parentId: tree.id, values: { title: 'Tuyến' } }).nodeId;
  assert.throws(() => applyStrategyAction(tree, { action: 'create', revision: originalRevision, parentId: tree.id, values: { title: 'Stale' } }), error => error.code === 'CONFLICT');
  assert.throws(() => apply(tree, 'update', { id: line, parentId: line, values: { title: 'Sai cấp' } }));
  assert.equal(tree.children.length, 1);
});

test('a content line can contain sub-lines and content angles', () => {
  const tree = defaultStrategy();
  const line = apply(tree, 'create', { parentId: tree.id, type: 'line', values: { title: 'Tuyến chính' } }).nodeId;
  const subline = apply(tree, 'create', { parentId: line, type: 'line', values: { title: 'Tuyến phụ' } }).nodeId;
  const directAngle = apply(tree, 'create', { parentId: line, type: 'angle', values: { title: 'Angle trực tiếp' } }).nodeId;
  const nestedAngle = apply(tree, 'create', { parentId: subline, type: 'angle', values: { title: 'Angle trong tuyến phụ' } }).nodeId;

  assert.deepEqual(tree.children[0].children.map(node => node.type), ['line', 'angle']);
  assert.equal(tree.children[0].children[0].children[0].id, nestedAngle);
  assert.equal(tree.children[0].children[1].id, directAngle);
  assert.doesNotThrow(() => validateStrategy(tree));

  apply(tree, 'update', { id: subline, parentId: tree.id, values: { title: 'Tuyến chính mới' } });
  assert.equal(tree.children.at(-1).id, subline);
  assert.throws(() => apply(tree, 'create', { parentId: tree.id, type: 'angle', values: { title: 'Sai cấp' } }));
});

test('existing Production Log is migrated with an empty strategy and persists it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thread-strategy-test-'));
  try {
    const file = path.join(dir, 'production-log.json');
    fs.writeFileSync(file, JSON.stringify({ schema: 1, stories: [], jobs: [], strategy: defaultStrategy(), createdAt: new Date().toISOString() }));
    const store = new Store(dir);
    assert.equal(store.data.strategies[0].id, 'strategy-root');
    assert.equal('strategy' in store.data, false);
    assert.deepEqual(store.data.strategies[0].children, []);
    store.transact(data => applyStrategyAction(data.strategies[0], { action: 'create', revision: data.strategies[0].revision, parentId: 'strategy-root', values: { title: 'Tuyến persisted' } }));
    assert.equal(new Store(dir).data.strategies[0].children[0].title, 'Tuyến persisted');
    assert.ok(fs.existsSync(file + '.bak'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
