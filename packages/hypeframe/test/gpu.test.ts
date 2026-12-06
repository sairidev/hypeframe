// GPU mode on Linux servers with an NVIDIA GPU (Google Colab T4/L4/A100), checked without a GPU: the ways to the GPU are
// tried in turn, the first whose WebGL renderer is not software is remembered (and only a known way is ever read back),
// renders use it, and when no way reaches the GPU renders stay in software instead of losing WebGL.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-gpu-'));
process.env.HYPEFRAME_DIR = DIR;
const { NVIDIA_WAYS, gpuArgs, gpuName, probeGpu, savedGpuWay, softwareGpuArgs, softwareRenderer } = await import('../src/render/chrome.js');
const info = (renderer: string) => ({ version: '158.0.0.0', avc: true, transparent: false, renderer });
const T4 = 'ANGLE (NVIDIA, Vulkan 1.3.277 (NVIDIA Tesla T4 (0x00001EB8)), NVIDIA)';

test('software renderers are recognised; a GPU renderer is not', () => {
  for (const r of ['', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'llvmpipe (LLVM 15.0.7, 256 bits)', 'Microsoft Basic Render Driver']) assert.equal(softwareRenderer(r), true, r);
  assert.equal(softwareRenderer(T4), false);
});

test('GPU names are short', () => {
  assert.equal(gpuName(T4), 'Tesla T4');
  assert.equal(gpuName('ANGLE (NVIDIA, Vulkan 1.3 (NVIDIA L4 (0x27B8)), NVIDIA)'), 'L4');
  assert.equal(gpuName('ANGLE (NVIDIA, Vulkan 1.3 (NVIDIA A100-SXM4-40GB (0x20B0)), NVIDIA)'), 'A100-SXM4-40GB');
});

test('renders: software without --gpu; the system GPU path off Linux+NVIDIA; software on Linux+NVIDIA until a way is found', () => {
  assert.equal(gpuArgs(false, true, false), softwareGpuArgs);
  assert.deepEqual(gpuArgs(true, false, false), []);
  assert.deepEqual(gpuArgs(true, true, true), []);
  assert.equal(gpuArgs(true, true, false), softwareGpuArgs);
});

test('the ways are tried in turn; the first that reaches the GPU is remembered, tried first next time, and used for renders', async () => {
  const tried: string[] = [];
  const first = await probeGpu(async (way) => (tried.push(way.join(' ')), info(way === NVIDIA_WAYS[0] ? 'SwiftShader' : T4)));
  assert.equal(first?.gpu, T4);
  assert.deepEqual(tried, NVIDIA_WAYS.map((w) => w.join(' ')));
  assert.deepEqual(savedGpuWay(), NVIDIA_WAYS[1]);
  assert.deepEqual(gpuArgs(true, true, false), NVIDIA_WAYS[1]);
  tried.length = 0;
  await probeGpu(async (way) => (tried.push(way.join(' ')), info(T4)));
  assert.deepEqual(tried, [NVIDIA_WAYS[1].join(' ')]);
});

test('a way that fails to start is skipped; when none reaches the GPU the remembered way is forgotten', async () => {
  const r = await probeGpu(async (way) => {
    if (way === NVIDIA_WAYS[1]) throw new Error('GPU process isn\'t usable');
    return info('llvmpipe (LLVM 15.0.7, 256 bits)');
  });
  assert.equal(r, null);
  assert.equal(savedGpuWay(), null);
  assert.equal(gpuArgs(true, true, false), softwareGpuArgs);
});

test('only a known way is read back from chrome-gpu.json (the file never adds other flags to Chrome)', () => {
  fs.writeFileSync(path.join(DIR, 'chrome-gpu.json'), JSON.stringify({ args: ['--use-angle=vulkan', '--remote-debugging-address=0.0.0.0'] }));
  assert.equal(savedGpuWay(), null);
  fs.writeFileSync(path.join(DIR, 'chrome-gpu.json'), JSON.stringify({ args: [...NVIDIA_WAYS[0]] }));
  assert.deepEqual(savedGpuWay(), NVIDIA_WAYS[0]);
  fs.rmSync(DIR, { recursive: true, force: true });
});
