const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { testDirectory } = require('../p2/test-directory.cjs');
const { createStartupStatus, createWindowReadiness } = require('../../src/main/startup-status.cjs');
test('startup: a hidden window cannot report success', () => {
  const output = path.join(testDirectory('startup-hidden-'), 'status.json');
  const status = createStartupStatus(output);
  assert.equal(status.ready(false), false);
  assert.equal(fs.existsSync(output), false);
  assert.equal(status.ready(true), true);
  assert.equal(JSON.parse(fs.readFileSync(output)).status, 'ready');
});
test('startup: failure cannot be overwritten by a late ready event', () => {
  const output = path.join(testDirectory('startup-failed-'), 'status.json');
  const status = createStartupStatus(output);
  status.fail('renderer', new Error('synthetic failure'));
  assert.equal(status.ready(true), false);
  const result = JSON.parse(fs.readFileSync(output));
  assert.equal(result.status, 'failed');
  assert.equal(result.stage, 'renderer');
  assert.match(result.error, /synthetic failure/);
});
test('startup: later runtime errors do not replace the startup receipt', () => {
  const output = path.join(testDirectory('startup-ready-'), 'status.json');
  const status = createStartupStatus(output);
  status.ready(true);
  assert.equal(status.fail('later', 'failure'), false);
  assert.equal(JSON.parse(fs.readFileSync(output)).status, 'ready');
});
test('startup: renderer before visible window waits and finishes on window event',()=>{
  const output=path.join(testDirectory('startup-renderer-first-'),'status.json'),startup=createStartupStatus(output);
  let visible=false,clears=0;
  const gate=createWindowReadiness({startup,show(){},isVisible:()=>visible,onReady:()=>clears++});
  gate.rendererReady();assert.equal(clears,0);assert.equal(fs.existsSync(output),false);
  visible=true;gate.windowReady();assert.equal(clears,1);assert.equal(JSON.parse(fs.readFileSync(output)).status,'ready');
  gate.rendererReady();assert.equal(clears,1);
});
test('startup: window before renderer waits; hidden or failed state never cancels timeout',()=>{
  const output=path.join(testDirectory('startup-window-first-'),'status.json'),startup=createStartupStatus(output);
  let visible=true,clears=0;
  const gate=createWindowReadiness({startup,show(){},isVisible:()=>visible,onReady:()=>clears++});
  gate.windowReady();assert.equal(clears,0);assert.equal(fs.existsSync(output),false);
  visible=false;gate.rendererReady();assert.equal(clears,0);startup.fail('renderer-timeout','synthetic timeout');
  visible=true;gate.windowReady();assert.equal(clears,0);assert.equal(JSON.parse(fs.readFileSync(output)).stage,'renderer-timeout');
});
test('startup: a visible window alone does not finish until renderer is ready',()=>{
  const output=path.join(testDirectory('startup-visible-first-'),'status.json'),startup=createStartupStatus(output);let clears=0;
  const gate=createWindowReadiness({startup,show(){},isVisible:()=>true,onReady:()=>clears++});
  gate.windowReady();assert.equal(fs.existsSync(output),false);gate.rendererReady();assert.equal(clears,1);assert.equal(JSON.parse(fs.readFileSync(output)).visible,true);
});
