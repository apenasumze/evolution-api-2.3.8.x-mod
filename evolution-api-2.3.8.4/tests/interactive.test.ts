import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildSingleSelectButton,
  toNativeFlowButton,
} from '../src/api/integrations/channel/whatsapp/helpers/interactiveMessage.helper';

const deps = {
  generateRandomId: () => 'id-fixo',
  mapKeyType: new Map<any, string>([['random', 'random_key']]),
};

test('toNativeFlowButton: reply vira quick_reply com id', () => {
  const b = toNativeFlowButton({ type: 'reply', displayText: 'Ver', id: 'b1' } as any, deps);
  assert.equal(b.name, 'quick_reply');
  const p = JSON.parse(b.buttonParamsJson);
  assert.equal(p.display_text, 'Ver');
  assert.equal(p.id, 'b1');
});

test('toNativeFlowButton: url vira cta_url', () => {
  const b = toNativeFlowButton(
    { type: 'url', displayText: 'Site', url: 'https://exemplo.com' } as any,
    deps,
  );
  assert.equal(b.name, 'cta_url');
  assert.equal(JSON.parse(b.buttonParamsJson).url, 'https://exemplo.com');
});

test('toNativeFlowButton: copy vira cta_copy', () => {
  const b = toNativeFlowButton({ type: 'copy', displayText: 'Copiar', copyCode: 'EVO' } as any, deps);
  assert.equal(b.name, 'cta_copy');
  assert.equal(JSON.parse(b.buttonParamsJson).copy_code, 'EVO');
});

test('toNativeFlowButton: pix vira payment_info com a chave', () => {
  const b = toNativeFlowButton(
    { type: 'pix', displayText: 'PIX', name: 'Loja', key: 'chave-123', keyType: 'random' } as any,
    deps,
  );
  assert.equal(b.name, 'payment_info');
  const p = JSON.parse(b.buttonParamsJson);
  assert.equal(p.payment_settings[0].pix_static_code.key, 'chave-123');
  assert.equal(p.payment_settings[0].pix_static_code.merchant_name, 'Loja');
});

test('buildSingleSelectButton: monta sections e rows', () => {
  const b = buildSingleSelectButton('Ver opções', [
    { title: 'Semana', rows: [{ title: 'Segunda', description: '09h', rowId: 'seg' }] },
  ]);
  assert.equal(b.name, 'single_select');
  const p = JSON.parse(b.buttonParamsJson);
  assert.equal(p.title, 'Ver opções');
  assert.equal(p.sections[0].rows[0].id, 'seg');
  assert.equal(p.sections[0].rows[0].title, 'Segunda');
});
