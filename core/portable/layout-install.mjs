import path from 'node:path';
import {runStructure,undoInstalledLayout} from './lib/structure.mjs';

try {
  const [action,project,run] = process.argv.slice(2);
  if (!project || !path.isAbsolute(project) || path.resolve(project)===path.parse(project).root) throw Error('PROJECT_DIRECTORY_REQUIRED');
  if (action==='undo') undoInstalledLayout(path.resolve(project),run);
  else console.log(JSON.stringify(runStructure(path.resolve(project),action)));
} catch (error) {
  console.error(error.message);
  process.exitCode=2;
}
