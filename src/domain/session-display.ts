export const DERIVED_SESSION_SUFFIX = '（衍生）';

export function isDerivedSessionName(name: string): boolean {
  return /（衍生）\s*$/.test(name) || /\(衍生\)\s*$/.test(name);
}

export function sessionDisplayName(name: string): string {
  return name.replace(/\s*[（(]衍生[）)]\s*$/, '').trim();
}
