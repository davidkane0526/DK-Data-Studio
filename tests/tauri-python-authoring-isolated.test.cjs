'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { readPluginPackageFile } = require('../desktop/plugin-package-reader');
const { normalizePluginPackage } = require('../desktop/plugin-package');

const configured = process.env.DKDS_TEST_TRUSTED_PYTHON;
const sdkFiles = [
  'dkds_source_import.py', 'dkds_source_workflow.py', 'dkds_table_transform.py',
  'dkds_table_transform_task.py', 'dkds_plugin_gen.py', 'dkds_portable_task.py'
];
const sdkPath = path.resolve(__dirname, '../sdk/python');
const shim = [
  'import os,runpy,sys',
  'root=os.getcwd()',
  'sys.path.insert(0,root)',
  'script=os.path.join(root,"dkds_source_import.py")',
  'sys.argv=[script,*sys.argv[1:]]',
  'runpy.run_path(script,run_name="__main__")'
].join(';');
const source = 'raise RuntimeError("SELECTED_SOURCE_MUST_NOT_EXECUTE")\ndef times_two(value: float=1.0) -> dict:\n    return {"result": value*2}\n';

test('isolated trusted compiler produces Python and notebook packages without executing selected input', {
  skip: !configured && 'Set DKDS_TEST_TRUSTED_PYTHON to an explicitly trusted canonical interpreter; no PATH lookup.'
}, async () => {
  // Explicit consent to this fixture binary is not a product runtime trust policy.
  assert(path.isAbsolute(configured), 'Test interpreter must be an explicit absolute path.');
  assert.equal(fs.realpathSync.native(configured), configured, 'Use the canonical interpreter path.');
  assert(fs.statSync(configured).isFile());
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dkds-authoring-test-'));
  try {
    const sdk = path.join(work, 'sdk'), input = path.join(work, 'input');
    fs.mkdirSync(sdk);
    fs.mkdirSync(input);
    for (const file of sdkFiles) fs.copyFileSync(path.join(sdkPath, file), path.join(sdk, file), fs.constants.COPYFILE_EXCL);
    const run = (...args) => {
      const env = process.platform === 'win32' && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {};
      const result = spawnSync(configured, ['-I', '-S', '-B', '-X', 'utf8', '-c', shim, ...args], {
        cwd: sdk, env, timeout: 30000, maxBuffer: 1024 * 1024, encoding: 'utf8', windowsHide: true
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr || result.stdout);
    };
    for (const [extension, contents, kind] of [
      ['py', source, 'python'],
      ['ipynb', JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [{
        cell_type: 'code', metadata: {}, execution_count: 1, source: source.split(/(?<=\n)/),
        outputs: [{ output_type: 'stream', name: 'stdout', text: ['NOTEBOOK_OUTPUT_MUST_NOT_PROPAGATE'] }]
      }] }), 'jupyter']
    ]) {
      const selected = path.join(input, `sample-${extension}.${extension}`);
      fs.writeFileSync(selected, contents, { flag: 'wx' });
      const analysis = path.join(work, `${extension}-analysis.json`);
      const build = path.join(work, `${extension}-build.json`);
      const archive = path.join(work, `${extension}.dkplugin`);
      run('analyze', selected, '--output', analysis);
      const detected = JSON.parse(fs.readFileSync(analysis, 'utf8')).sourceModel;
      assert.equal(detected.kind, kind);
      const selectedFunction = detected.functions.find(row => row.name === 'times_two');
      assert(selectedFunction.blueprint.buildable);
      run('build', selected, '--function-id', selectedFunction.id, '--package', archive, '--report', build);
      const pkg = readPluginPackageFile(archive);
      normalizePluginPackage(pkg, { allowBuiltinId: false });
      assert.equal(pkg.schema, 1);
      assert.equal(pkg.manifest.apiVersion, '1.19.0');
      assert.equal(pkg.manifest.tasks.length, 1);
      assert(pkg.manifest.requiresCore.includes('execution.tasks'));
      const task = pkg.files[pkg.manifest.tasks[0].entry];
      assert.equal(typeof task, 'string');
      // This evaluates only generated JS from this fixed fixture, not arbitrary
      // input; it proves numeric semantics, not the native Worker transport.
      const worker = {};
      runInNewContext(task, { self: worker }, { timeout: 1000 });
      const result = await worker.DKDSTaskDefinition.run({ value: 4 }, {});
      assert.equal(JSON.stringify(result), '{"result":8}');
      for (const [name, body] of Object.entries(pkg.files)) {
        assert.doesNotMatch(name, /\.(?:py[co]?|ipynb)$/i);
        assert.doesNotMatch(String(body), /SELECTED_SOURCE_MUST_NOT_EXECUTE|NOTEBOOK_OUTPUT_MUST_NOT_PROPAGATE/);
      }
      assert.equal(fs.readFileSync(selected, 'utf8'), contents);
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
