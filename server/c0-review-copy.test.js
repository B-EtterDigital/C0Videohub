// The review copy uses an H.264 encoder this ffmpeg has: C0VIBE's own build comes without libx264.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyEncoderArgs } from './media.js';

const codec = list => copyEncoderArgs(list)[1];

test('x264 where ffmpeg has it', () => assert.equal(codec(' V....D libopenh264  OpenH264\n V....D libx264  x264'), 'libx264'));
test('OpenH264 where it does not', () => assert.equal(codec(' V....D libopenh264  OpenH264\n V....D h264_nvenc  NVENC'), 'libopenh264'));
test('libx264rgb alone does not count as x264', () => assert.equal(codec(' V....D libx264rgb  RGB\n V....D libopenh264  OpenH264'), 'libopenh264'));
