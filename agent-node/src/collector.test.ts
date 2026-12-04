import assert from 'node:assert/strict';
import test from 'node:test';
import { collectDisks, estimateCpuPercent, parseUnixDfOutput } from './collector.js';

test('parseUnixDfOutput parses GCP Linux df -Pk and ignores tmpfs/snap', () => {
  const sample = [
    'Filesystem     1024-blocks     Used Available Capacity Mounted on',
    'udev               4020112        0   4020112       0% /dev',
    'tmpfs               808120     1280    806840       1% /run',
    '/dev/sda1         30408704 28280094   2128610      93% /',
    '/dev/sdb1        104857600 52428800  52428800      50% /mnt/data',
    '/dev/loop0           65536    65536         0     100% /snap/core20/1',
  ].join('\n');

  const disks = parseUnixDfOutput(sample);
  assert.equal(disks.length, 2);
  assert.equal(disks[0].mount, '/');
  assert.equal(disks[0].usedPercent, 93);
  assert.equal(disks[1].mount, '/mnt/data');
  assert.equal(disks[1].usedPercent, 50);
});

test('collectDisks returns at least one disk on current host', () => {
  const disks = collectDisks();
  assert.ok(disks.length >= 1, 'Deve coletar pelo menos um disco local');
  assert.ok(disks[0].totalGb > 0);
});

test('estimateCpuPercent returns a value between 0 and 100', async () => {
  const pct = await estimateCpuPercent(100);
  assert.ok(Number.isFinite(pct));
  assert.ok(pct >= 0 && pct <= 100);
});
