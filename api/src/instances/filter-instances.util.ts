type Filterable = {
  projectSlug: string;
  branch: string;
  branchSlug: string;
  status: string;
  clickupTaskId: string | null;
};

export type InstanceFilter = {
  project?: string;
  branch?: string;
  task?: string;
  status?: string;
};

/** Exact, case-insensitive match on every filter that was sent. */
export function filterInstances<T extends Filterable>(
  rows: T[],
  filter: InstanceFilter,
): T[] {
  const matches = (wanted: string | undefined, ...values: (string | null)[]) => {
    const w = wanted?.trim().toLowerCase();
    return !w || values.some((v) => v?.toLowerCase() === w);
  };
  return rows.filter(
    (r) =>
      matches(filter.project, r.projectSlug) &&
      matches(filter.branch, r.branch, r.branchSlug) &&
      matches(filter.task, r.clickupTaskId, r.branch, r.branchSlug) &&
      matches(filter.status, r.status),
  );
}
