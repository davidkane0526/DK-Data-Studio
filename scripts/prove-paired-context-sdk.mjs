// Only an already-approved disposable loopback adapter in hosted fixture CI.
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const url=process.env.DKDS_SCOPED_MCP_URL,token=process.env.DKDS_SCOPED_MCP_TOKEN;
assert.equal(process.env.GITHUB_REPOSITORY,'davidkane0526/DK-Data-Studio');
assert.equal(process.env.GITHUB_REF,'refs/heads/proof/paired-mcp-context-64');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.match(url,/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/mcp$/);
assert.match(token,/^[0-9a-f]{64}$/);
const client=new Client({name:'DKDS context SDK fixture',version:'1'},{capabilities:{}});
const transport=new StreamableHTTPClientTransport(new URL(url),{requestInit:{headers:{'x-dkds-token':token}}});
try{
  await client.connect(transport);
  const capabilities=client.getServerCapabilities();
  assert.equal(capabilities?.tools,undefined);
  assert.ok(capabilities?.resources);
  const list=await client.listResources();
  assert.deepEqual(list.resources.map(({uri})=>uri),['dkts://paired/current-test']);
  const read=await client.readResource({uri:'dkts://paired/current-test'});
  assert.equal(read.contents.length,1);
  const content=read.contents[0];
  assert.equal(content.uri,'dkts://paired/current-test');
  assert.equal(content.mimeType,'application/json');
  assert.deepEqual(JSON.parse(content.text),{schema:1,version:'0.0.1',connection:'disconnected',selectedTestKind:'dc',activeRun:null,shutdownUnknown:false});
  console.log('OFFICIAL MCP TYPE-SCRIPT SDK PASS: initialization, notification, resource discovery and fixed typed read; no tools capability.');
}catch{
  // Avoid echoing network messages, URL, headers or the fixture token.
  console.error('Official MCP SDK fixture failed while negotiating or reading the fixed current-test resource.');process.exitCode=1;
}finally{await client.close();}
