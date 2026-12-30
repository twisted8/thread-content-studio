import { randomUUID } from 'node:crypto';
import { AppError, text } from './domain.mjs';

const TYPES = new Set(['strategy', 'line', 'angle', 'branch']);
const STATUS = new Set(['planning', 'ready']);
const CHILDREN = {
  strategy: new Set(['line']),
  line: new Set(['line', 'angle']),
  angle: new Set(['branch']),
  branch: new Set(['branch'])
};

function canContain(parentType, childType) {
  return Boolean(CHILDREN[parentType]?.has(childType));
}

const now = () => new Date().toISOString();

export function defaultStrategy() {
  const at = now();
  return {
    id: 'strategy-root',
    type: 'strategy',
    title: 'Chiến lược nội dung',
    objective: '',
    audience: '',
    message: '',
    notes: '',
    status: 'planning',
    collapsed: false,
    children: [],
    revision: 1,
    createdAt: at,
    updatedAt: at
  };
}

export function createStrategy(input = {}) {
  const root = defaultStrategy();
  root.id = randomUUID();
  Object.assign(root, values(input, { title: 'Chiến lược mới' }));
  return root;
}

function values(input = {}, current = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError('Thông tin node không hợp lệ.');
  const status = input.status === undefined ? current.status || 'planning' : input.status;
  if (!STATUS.has(status)) throw new AppError('Trạng thái node không hợp lệ.');
  return {
    title: text(input.title === undefined ? current.title : input.title, 'tên node', 160, true),
    objective: text(input.objective === undefined ? current.objective : input.objective, 'mục tiêu', 2000),
    audience: text(input.audience === undefined ? current.audience : input.audience, 'độc giả', 1000),
    message: text(input.message === undefined ? current.message : input.message, 'thông điệp chính', 2000),
    notes: text(input.notes === undefined ? current.notes : input.notes, 'ghi chú', 6000),
    status
  };
}

function locate(root, id, parent = null, index = -1, path = []) {
  if (root.id === id) return { node: root, parent, index, path: [...path, root] };
  for (let i = 0; i < root.children.length; i++) {
    const found = locate(root.children[i], id, root, i, [...path, root]);
    if (found) return found;
  }
  return null;
}

function contains(root, id) {
  return root.id === id || root.children.some(child => contains(child, id));
}

function validateTreeNode(input, parentType = null, seen = new Set(), depth = 0, counter = { value: 0 }) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError('Dữ liệu cây không hợp lệ.');
  if (depth > 12) throw new AppError('Cây nội dung sâu quá 12 cấp.');
  if (++counter.value > 500) throw new AppError('Cây nội dung tối đa 500 node.');
  if (typeof input.id !== 'string' || !input.id || input.id.length > 100 || seen.has(input.id)) throw new AppError('Mã node không hợp lệ hoặc bị trùng.');
  seen.add(input.id);
  if (!TYPES.has(input.type)) throw new AppError('Loại node không hợp lệ.');
  if (parentType === null && input.type !== 'strategy') throw new AppError('Node gốc phải là chiến lược.');
  if (parentType !== null && !canContain(parentType, input.type)) throw new AppError('Cấp của nhánh nội dung không hợp lệ.');
  if (!Array.isArray(input.children)) throw new AppError('Danh sách nhánh con không hợp lệ.');
  const cleanValues = values(input);
  return {
    id: input.id,
    type: input.type,
    ...cleanValues,
    collapsed: Boolean(input.collapsed),
    children: input.children.map(child => validateTreeNode(child, input.type, seen, depth + 1, counter))
  };
}

export function validateStrategy(input) {
  const root = validateTreeNode(input);
  return {
    ...root,
    revision: Number.isInteger(input.revision) && input.revision > 0 ? input.revision : 1,
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : now(),
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : now()
  };
}

function requireRevision(strategy, revision) {
  if (!Number.isInteger(revision) || revision !== strategy.revision) throw new AppError('Cây nội dung đã thay đổi ở tab khác. Tải bản mới trước khi lưu.', 409, 'CONFLICT');
}

function parentFor(strategy, id) {
  const found = locate(strategy, id);
  if (!found) throw new AppError('Không tìm thấy node.', 404, 'NOT_FOUND');
  return found;
}

export function applyStrategyAction(strategy, input = {}) {
  requireRevision(strategy, input.revision);
  let nodeId = input.id || strategy.id;
  switch (input.action) {
    case 'create': {
      const parent = parentFor(strategy, input.parentId).node;
      // Preserve the old implicit behavior for existing clients. A line still
      // defaults to an angle; the current UI sends type="line" for a sub-line.
      const type = input.type || (parent.type === 'strategy' ? 'line' : parent.type === 'line' ? 'angle' : 'branch');
      if (!TYPES.has(type) || !canContain(parent.type, type)) throw new AppError('Không thể thêm loại nhánh này tại đây.');
      const title = type === 'line'
        ? parent.type === 'line' ? 'Tuyến phụ mới' : 'Tuyến nội dung mới'
        : type === 'angle' ? 'Content angle mới' : 'Nhánh triển khai mới';
      const data = values(input.values, { title });
      const node = { id: randomUUID(), type, ...data, collapsed: false, children: [] };
      parent.children.push(node);
      parent.collapsed = false;
      nodeId = node.id;
      break;
    }
    case 'update': {
      const found = parentFor(strategy, input.id);
      Object.assign(found.node, values(input.values, found.node));
      if (found.parent && input.parentId !== undefined && input.parentId !== found.parent.id) {
        const target = parentFor(strategy, input.parentId).node;
        if (contains(found.node, target.id)) throw new AppError('Không thể chuyển node vào chính nhánh con của nó.');
        if (!canContain(target.type, found.node.type)) throw new AppError('Node cha không đúng cấp nội dung.');
        found.parent.children.splice(found.index, 1);
        target.children.push(found.node);
        target.collapsed = false;
      }
      break;
    }
    case 'delete': {
      const found = parentFor(strategy, input.id);
      if (!found.parent) throw new AppError('Không thể xóa node chiến lược gốc.');
      found.parent.children.splice(found.index, 1);
      nodeId = found.parent.id;
      break;
    }
    case 'collapse': {
      const found = parentFor(strategy, input.id);
      found.node.collapsed = Boolean(input.collapsed);
      break;
    }
    case 'replace': {
      const restored = validateStrategy(input.root);
      if (restored.id !== strategy.id) throw new AppError('Bản khôi phục không thuộc chiến lược này.');
      const revision = strategy.revision;
      const createdAt = strategy.createdAt;
      for (const key of Object.keys(strategy)) delete strategy[key];
      Object.assign(strategy, restored, { revision, createdAt });
      nodeId = strategy.id;
      break;
    }
    default:
      throw new AppError('Thao tác cây nội dung không hợp lệ.');
  }
  validateStrategy(strategy);
  strategy.revision += 1;
  strategy.updatedAt = now();
  return { strategy, nodeId };
}
