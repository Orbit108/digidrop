// The release build fills this table. Saves and arena codes keep logical paths.
const paths: Record<string, string> = {};

export function assetPath(path: string) {
  return paths[path.replace(/^\.\//, "")] ?? path;
}
