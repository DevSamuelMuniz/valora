import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { normalizeRecipient, phoneFromJid, recipientJid } from '../src/phone.js';

describe('normalizeRecipient', () => {
  it('aceita número já normalizado com DDI', () => {
    assert.equal(normalizeRecipient('5585999572599'), '5585999572599');
    assert.equal(normalizeRecipient('551134567890'), '551134567890');
  });

  it('limpa +, espaços, parênteses e hífen', () => {
    assert.equal(normalizeRecipient('+55 (85) 99957-2599'), '5585999572599');
  });

  it('rejeita letra, curto, longo e DDI começando com 0', () => {
    assert.equal(normalizeRecipient('5585abc72599'), null);
    assert.equal(normalizeRecipient('85999572599'), '85999572599'); // 11 dígitos: tamanho válido, DDI é responsabilidade de quem enfileira
    assert.equal(normalizeRecipient('12345'), null);
    assert.equal(normalizeRecipient('5'.repeat(16)), null);
    assert.equal(normalizeRecipient('05585999572599'), null);
    assert.equal(normalizeRecipient(''), null);
    assert.equal(normalizeRecipient(null), null);
    assert.equal(normalizeRecipient(undefined), null);
  });
});

describe('jid', () => {
  it('monta o JID do destinatário', () => {
    assert.equal(recipientJid('5585999572599'), '5585999572599@s.whatsapp.net');
  });

  it('extrai o telefone do JID do aparelho (com sufixo de device)', () => {
    assert.equal(phoneFromJid('5585999572599:12@s.whatsapp.net'), '5585999572599');
    assert.equal(phoneFromJid('5585999572599@s.whatsapp.net'), '5585999572599');
    assert.equal(phoneFromJid(''), null);
    assert.equal(phoneFromJid(undefined), null);
  });
});
