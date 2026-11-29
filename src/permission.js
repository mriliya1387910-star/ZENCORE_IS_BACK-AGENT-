import path from 'node:path';

// How the human is asked (terminal prompt or a Bale message). The CLI and the
// Bale bridge install this at startup; with no asker, outside access is denied.
let asker = null;

// Folders the user allowed for the rest of this run ("always").
const grants = new Set();

export function setPermissionAsker(fn) {
  asker = typeof fn === 'function' ? fn : null;
}

function isUnder(abs, dir) {
  const base = dir.endsWith(path.sep) ? dir : dir + path.sep;
  return abs === dir || abs.startsWith(base);
}

export function isGranted(abs) {
  for (const dir of grants) if (isUnder(abs, dir)) return true;
  return false;
}

export function grantDir(dir) {
  if (dir) grants.add(path.resolve(dir));
}

export function grantedDirs() {
  return [...grants];
}

export function clearGrants() {
  grants.clear();
}

/**
 * Ask the human whether a path outside the workspace may be used.
 * Returns 'once', 'always' or false (denied / nobody to ask).
 */
export async function askAccess({ action = 'read', target, tool = '' } = {}) {
  if (!asker) return false;
  try {
    const answer = await asker({ action, target, tool });
    return answer === 'always' || answer === 'once' ? answer : false;
  } catch {
    return false;
  }
}
