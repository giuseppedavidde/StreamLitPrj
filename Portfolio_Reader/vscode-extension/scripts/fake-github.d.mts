export interface FakeGitHub {
  files: Map<string, string>;
  requests: { method: string; host: string; path: string; authorization: string | null }[];
}
export function installFakeGitHub(target: { fetch?: typeof fetch }, options?: { readOnly?: boolean; auto?: string }): FakeGitHub;
