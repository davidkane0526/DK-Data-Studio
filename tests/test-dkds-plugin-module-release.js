'use strict';
// Replacing, rolling back or uninstalling a plugin must forget the modules it
// registered, and only the plugin kernel may do that.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const window={};
vm.runInNewContext(read('src/core/plugins/module-runtime.js'),{window});
const modules=window.DKDSPluginModules,host=window.DKDSPluginModuleHost;
assert.equal(typeof host?.release,'function','module runtime hands the kernel a release handle');
assert.equal(modules.release,undefined,'plugins get no release on the public facade');
assert.ok(!Object.keys(window).includes('DKDSPluginModuleHost'),'the handle is not enumerable');
modules.define('demo.plugin','capabilities',{v:1});
modules.define('other.plugin','capabilities',{v:9});
assert.throws(()=>modules.define('demo.plugin','capabilities',{v:2}),/already defined/);
assert.equal(JSON.stringify(host.release('demo.plugin')),'["capabilities"]');
assert.equal(modules.list('demo.plugin').length,0);
assert.equal(modules.get('other.plugin','capabilities').v,9,'other plugins keep their modules');
modules.define('demo.plugin','capabilities',{v:2});
assert.equal(modules.get('demo.plugin','capabilities').v,2,'the plugin registers again after release');
const context=read('src/core/plugins/kernel/modules/context.js');
assert.ok(context.includes('delete window.DKDSPluginModuleHost'),'the kernel removes the handle once it has it');
const kernel=read('src/core/plugins/kernel/modules/package-runtime.js');
const remove=/function removeDefinition\(id\)\{[\s\S]*?\n\}/.exec(context)?.[0]||'';
assert.ok(remove.includes('moduleHost?.release?.(id)'),'removing a plugin definition releases its modules');
assert.ok(kernel.includes("removeDefinition}=require('./context')")&&!kernel.includes('function removeDefinition'),'the package runtime removes definitions through the context');
assert.ok(/await deactivate\(id,\{captureProject:true\}\);\s*removeDefinition\(id\);/.test(kernel),'replace releases the old modules before loading the new package');
console.log('DKDS plugin module release on replace, rollback and uninstall PASS');
