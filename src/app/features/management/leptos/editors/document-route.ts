export const standaloneManagementEditorsEnabled = true;

export interface ManagementEditorRoute {
  kind: 'ingredient' | 'dish';
  id: string | null;
  aiEntry: boolean;
}

export function managementEditorRoute(path: string): ManagementEditorRoute | null {
  let url: URL;
  try {
    url = new URL(path, location.origin);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  const match = /^\/tabs\/management\/(ingredient|dish)\/(new|edit\/([^/]+))\/?$/u.exec(
    url.pathname,
  );
  if (!match) return null;
  let id: string | null = null;
  if (match[3]) {
    try {
      id = decodeURIComponent(match[3]);
    } catch {
      return null;
    }
  }
  return {
    kind: match[1] as ManagementEditorRoute['kind'],
    id,
    aiEntry: url.searchParams.get('mode') === 'ai',
  };
}
