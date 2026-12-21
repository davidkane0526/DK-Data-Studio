'use strict';
const {copyFileSync,mkdirSync,readFileSync,writeFileSync}=require('node:fs');
const {join,resolve}=require('node:path');

if(process.argv.length!==3)throw new Error('Usage: node stage.cjs <new isolated build folder>');
const fixture=__dirname,repo=resolve(fixture,'../../..'),source=join(repo,'src-tauri');
const dest=resolve(process.argv[2]);
// mkdir without recursive and without existing-folder fallback: never write into
// the real checkout or into any previous build directory.
mkdirSync(dest);
const src=join(dest,'src');mkdirSync(src);
const assetDir=join(dest,'assets');mkdirSync(assetDir);
const output=join(dest,'empty-web');mkdirSync(output);
writeFileSync(join(output,'index.html'),'<!doctype html><html lang="en"><meta charset="utf-8"><title>Startup control</title></html>\n');
for(const file of ['Cargo.toml','Cargo.lock'])copyFileSync(join(source,file),join(dest,file));
copyFileSync(join(source,'src','startup_trace.rs'),join(src,'startup_trace.rs'));
for(const file of ['main.rs','control_page.rs'])copyFileSync(join(fixture,file),join(src,file));
for(const icon of ['dkds-icon.ico','dkds-icon-source.png'])copyFileSync(join(repo,'assets',icon),join(assetDir,icon));
writeFileSync(join(dest,'build.rs'),'fn main() { tauri_build::build() }\n');
const production=JSON.parse(readFileSync(join(source,'tauri.conf.json'),'utf8'));
writeFileSync(join(dest,'tauri.conf.json'),JSON.stringify({
  productName:'DKDS Startup Control',
  identifier:'com.dk.datastudio.startupcontrol',
  version:production.version,
  build:{frontendDist:'empty-web'},
  app:{windows:[{...production.app.windows.find(row=>row.label==='main'),title:'DKDS Startup Control',url:'index.html'}],security:{capabilities:[],csp:"default-src 'none'"}},
  bundle:{active:false,icon:['assets/dkds-icon.ico','assets/dkds-icon-source.png']}
},null,2)+'\n');
