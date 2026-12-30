import { filterInstances } from './filter-instances.util';

const base = { projectSlug: 'app', status: 'active', clickupTaskId: null };
const rows = [
  { ...base, id: 1, branch: 'PROJ-1', branchSlug: 'proj-1' },
  { ...base, id: 2, branch: 'PROJ-10', branchSlug: 'proj-10', status: 'paused' },
  { ...base, id: 3, branch: 'fix/login', branchSlug: 'fix-login', clickupTaskId: 'PROJ-1' },
];
const ids = (f: Parameters<typeof filterInstances>[1]) =>
  filterInstances(rows, f).map((r) => r.id);

describe('filterInstances', () => {
  it('matches a task by link or branch, without prefix matches', () => {
    expect(ids({ task: 'proj-1' })).toEqual([1, 3]);
  });
  it('combines filters and ignores empty ones', () => {
    expect(ids({ project: 'APP', status: 'paused' })).toEqual([2]);
    expect(ids({ task: '' })).toEqual([1, 2, 3]);
  });
});
