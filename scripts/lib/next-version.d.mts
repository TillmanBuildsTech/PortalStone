export function affectsDist(paths: string[]): boolean;
export function nextVersion(input: { branch: string; packageVersion: string; tags: string[] }): {
  version: string;
  prerelease: boolean;
  notesStartTag: string | null;
};
