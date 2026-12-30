import fs from 'node:fs';
import path from 'node:path';
import {execFileAsync,root} from './common.mjs';

const files=['server.mjs'];
for(const folder of ['lib','public','scripts','tests']){
  for(const name of fs.readdirSync(path.join(root,folder)))if(/\.(?:mjs|cjs|js)$/.test(name))files.push(path.join(folder,name));
}
for(const file of files)await execFileAsync(process.execPath,['--check',file],{cwd:root});
console.log('Syntax checked: '+files.length+' JavaScript files.');
