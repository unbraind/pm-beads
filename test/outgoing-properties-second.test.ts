/** The other half of the random sequences, in a file of its own so that both halves run at the same time. */
import test from 'node:test';
import { outgoingModel } from './support/outgoing-model.ts';

test('the other 256 of 512 random mutation/export/delta/reconciliation sequences, seed 0x251026', t=>outgoingModel(t,0x251026,256));
