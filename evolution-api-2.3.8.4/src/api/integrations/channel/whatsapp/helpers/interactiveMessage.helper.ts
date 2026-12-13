import { Button, KeyType } from '@api/dto/sendMessage.dto';
import { BinaryNode } from 'baileys';

export type BizMode = 'attribute' | 'child' | 'both';

export function buildPaymentBizNode(
  name: 'payment_info' | 'order_details' = 'payment_info',
  mode: BizMode = 'attribute',
): BinaryNode {
  // WhatsApp sends payment requests as an attribute-only <biz native_flow_name="..."/>
  // (no <interactive> child). Adding the child makes the server reject the message.
  if (mode === 'child') {
    return {
      tag: 'biz',
      attrs: {},
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [{ tag: 'native_flow', attrs: { name } }],
        },
      ],
    };
  }
  return {
    tag: 'biz',
    attrs: { native_flow_name: name },
    content:
      mode === 'both'
        ? [
            {
              tag: 'interactive',
              attrs: { type: 'native_flow', v: '1' },
              content: [{ tag: 'native_flow', attrs: { name } }],
            },
          ]
        : [],
  };
}

export function buildInteractiveBizNode(mode: BizMode = 'child'): BinaryNode {
  const interactive = {
    tag: 'interactive',
    attrs: { type: 'native_flow', v: '1' },
    content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }],
  };
  if (mode === 'attribute') {
    return { tag: 'biz', attrs: { native_flow_name: 'mixed' }, content: [] };
  }
  return {
    tag: 'biz',
    attrs: mode === 'both' ? { native_flow_name: 'mixed' } : {},
    content: [interactive],
  };
}

/**
 * Biz node específico para `listMessage` legado.
 * Necessário para o WhatsApp Web/Desktop renderizar a lista — o moderno
 * (`interactiveMessage` + `single_select`) não é renderizado no Web.
 */
export function buildListBizNode(): BinaryNode {
  return {
    tag: 'biz',
    attrs: {},
    content: [{ tag: 'list', attrs: { type: 'product_list', v: '2' } }],
  };
}

type NativeFlowButton = { name: string; buttonParamsJson: string };

type NativeFlowDeps = {
  generateRandomId: () => string;
  mapKeyType: Map<KeyType, string>;
};

export function toNativeFlowButton(button: Button, deps: NativeFlowDeps): NativeFlowButton {
  const displayText = button.displayText ?? '';

  switch (button.type) {
    case 'url':
      return {
        name: 'cta_url',
        buttonParamsJson: JSON.stringify({
          display_text: displayText,
          url: button.url,
          merchant_url: button.url,
        }),
      };

    case 'call':
      return {
        name: 'cta_call',
        buttonParamsJson: JSON.stringify({
          display_text: displayText,
          phone_number: button.phoneNumber,
        }),
      };

    case 'copy':
      return {
        name: 'cta_copy',
        buttonParamsJson: JSON.stringify({
          display_text: displayText,
          copy_code: button.copyCode,
        }),
      };

    case 'reply':
      return {
        name: 'quick_reply',
        buttonParamsJson: JSON.stringify({
          display_text: displayText,
          id: button.id ?? deps.generateRandomId(),
        }),
      };

    case 'pix':
      return {
        name: 'payment_info',
        buttonParamsJson: JSON.stringify({
          currency: button.currency ?? 'BRL',
          total_amount: { value: 0, offset: 1 },
          reference_id: deps.generateRandomId(),
          type: 'physical-goods',
          order: {
            items: [
              {
                name: '',
                retailer_id: `custom-item-${deps.generateRandomId()}`,
                amount: { value: 0, offset: 1 },
                quantity: 0,
              },
            ],
            order_type: 'ORDER_WITHOUT_AMOUNT',
            status: 'payment_requested',
            subtotal: { value: 0, offset: 1 },
          },
          payment_settings: [
            {
              type: 'pix_static_code',
              pix_static_code: {
                merchant_name: button.name,
                key: button.key,
                key_type: deps.mapKeyType.get(button.keyType),
              },
            },
            {
              type: 'cards',
              cards: { enabled: false },
            },
          ],
          external_payment_configurations: [
            {
              payment_instruction: '',
              type: 'payment_instruction',
            },
          ],
          additional_note: '',
        }),
      };

    default:
      throw new Error(`Unsupported button type: ${(button as Button).type}`);
  }
}

type ListSection = {
  title: string;
  rows: Array<{ title: string; description?: string; rowId: string }>;
};

export function buildSingleSelectButton(buttonText: string, sections: ListSection[]): NativeFlowButton {
  const buttonParams = {
    title: buttonText || ' ',
    sections: (sections || []).map((section) => ({
      title: section.title || ' ',
      highlight_label: '',
      rows: (section.rows || []).map((row, index) => {
        const rowTitle = row.title || ' ';
        return {
          header: rowTitle,
          title: rowTitle,
          description: row.description || ' ',
          id: row.rowId || `row_${index}`,
        };
      }),
    })),
  };

  return {
    name: 'single_select',
    buttonParamsJson: JSON.stringify(buttonParams),
  };
}
