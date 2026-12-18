/** ClickUp custom task id like PROJ-4491 (prefix-number). */
export function isClickupCustomTaskId(taskId: string): boolean {
  return /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(taskId.trim());
}

/** Normalize custom ids to PREFIX-number (ClickUp stores them uppercase). */
export function normalizeClickupTaskId(taskId: string): string {
  const trimmed = taskId.trim();
  if (!isClickupCustomTaskId(trimmed)) return trimmed;
  const dash = trimmed.lastIndexOf('-');
  return `${trimmed.slice(0, dash).toUpperCase()}-${trimmed.slice(dash + 1)}`;
}

export function extractClickupTaskId(branch: string): string | null {
  const trimmed = branch.trim();
  if (!trimmed) return null;

  const customIds = trimmed.match(/[A-Za-z][A-Za-z0-9]*-\d+/g);
  if (customIds?.length) {
    return normalizeClickupTaskId(customIds[customIds.length - 1]);
  }

  const leaf = trimmed.split('/').pop() ?? trimmed;
  if (/^[a-z0-9]{6,12}$/i.test(leaf)) {
    return leaf;
  }

  return null;
}

/**
 * Accepts a ClickUp task URL or a bare task / custom ID.
 * Examples:
 * - https://app.clickup.com/t/86abc123
 * - https://app.clickup.com/t/PROJ-4491
 * - https://app.clickup.com/123/v/li/456/t/86abc123
 * - PROJ-4491
 */
export function parseClickupTaskRef(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed);
    const path = url.pathname;
    const tMatch = path.match(/\/t\/([^/?#]+)/i);
    if (tMatch?.[1]) {
      return normalizeClickupTaskId(decodeURIComponent(tMatch[1]));
    }
  } catch {
    // not a URL — treat as id
  }

  if (/^[A-Za-z][A-Za-z0-9]*-\d+$/.test(trimmed)) {
    return normalizeClickupTaskId(trimmed);
  }
  if (/^[a-z0-9]{6,12}$/i.test(trimmed)) {
    return trimmed;
  }

  return extractClickupTaskId(trimmed);
}

export const DEFAULT_CLICKUP_COMMENT_TEMPLATE =
  'Preview is ready for branch {{branch_name}} ({{project_name}}).\n{{preview_link}}';

/** Used when posting Amplify branch URLs to ClickUp (scheduler). */
export const DEFAULT_AMPLIFY_CLICKUP_COMMENT_TEMPLATE =
  'Amplify preview is ready for branch {{branch_name}}.\n{{preview_link}}';

export type ClickupCommentVars = {
  branch_name: string;
  project_name: string;
  preview_link: string;
  task_id: string;
};

export function renderClickupCommentTemplate(
  template: string,
  vars: ClickupCommentVars,
): string {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_match, key: string) => {
    const value = vars[key as keyof ClickupCommentVars];
    return value ?? '';
  });
}

export function maskClickupToken(token: string | null | undefined): {
  clickupApiTokenConfigured: boolean;
  clickupApiTokenLast4: string;
} {
  const trimmed = token?.trim() ?? '';
  if (!trimmed) {
    return { clickupApiTokenConfigured: false, clickupApiTokenLast4: '' };
  }
  return {
    clickupApiTokenConfigured: true,
    clickupApiTokenLast4: trimmed.slice(-4),
  };
}

export type ClickupLinkedTaskRef = {
  task_id?: string;
  link_id?: string;
};

export type ClickupDependencyRef = {
  task_id?: string;
  depends_on?: string;
};

/**
 * Collect related native task ids from GET /task payload (linked_tasks + dependencies),
 * excluding the primary task itself.
 */
export function extractRelatedNativeTaskIds(
  payload: {
    id?: string;
    linked_tasks?: ClickupLinkedTaskRef[] | null;
    dependencies?: ClickupDependencyRef[] | null;
  },
  selfId?: string | null,
): string[] {
  const self = new Set(
    [selfId, payload.id]
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean),
  );
  const ids = new Set<string>();
  const add = (raw: string | undefined) => {
    const id = raw?.trim();
    if (!id || self.has(id)) return;
    ids.add(id);
  };

  for (const link of payload.linked_tasks ?? []) {
    add(link.task_id);
    add(link.link_id);
  }
  for (const dep of payload.dependencies ?? []) {
    add(dep.task_id);
    add(dep.depends_on);
  }

  return [...ids];
}

/** Deduplicate searchable ClickUp ids (custom + native), preserving order. */
export function mergeClickupSearchIds(...groups: Array<string[] | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const group of groups) {
    for (const raw of group ?? []) {
      const id = raw?.trim();
      if (!id) continue;
      const key = isClickupCustomTaskId(id)
        ? normalizeClickupTaskId(id).toLowerCase()
        : id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(isClickupCustomTaskId(id) ? normalizeClickupTaskId(id) : id);
    }
  }
  return out;
}
