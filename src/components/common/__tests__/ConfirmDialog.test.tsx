import React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ConfirmDialog } from '../ConfirmDialog';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function mount(props: Partial<React.ComponentProps<typeof ConfirmDialog>>, onConfirm = vi.fn(), onCancel = vi.fn()) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(ConfirmDialog, { open: true, onConfirm, onCancel, ...props }));
  });
  return { onConfirm, onCancel };
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

const click = async (el: Element | null) => {
  await act(async () => {
    (el as HTMLButtonElement).click();
  });
};

describe('ConfirmDialog حوار تأكيد الحذف', () => {
  it('يعرض النصوص المطلوبة: السؤال والزرين', async () => {
    await mount({ description: 'شركة [كعبو]' });
    const html = container!.innerHTML;
    expect(html).toContain('هل أنت متأكد من الحذف؟');
    expect(html).toContain('تأكيد الحذف');
    expect(html).toContain('إلغاء');
    expect(html).toContain('شركة [كعبو]');
  });

  it('الإلغاء لا يستدعي الحذف ويغلق (زر الإلغاء)', async () => {
    const { onConfirm, onCancel } = await mount({});
    const btns = [...container!.querySelectorAll('button')];
    await click(btns.find(b => b.textContent === 'إلغاء') || null);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('التأكيد يستدعي العملية مرة واحدة فقط حتى مع النقر المزدوج أثناء الانشغال', async () => {
    const { onConfirm } = await mount({ isBusy: true });
    const btns = [...container!.querySelectorAll('button')];
    const confirmBtn = btns.find(b => (b.textContent || '').includes('تأكيد الحذف') || (b.textContent || '').includes('جاري الحذف')) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
    await click(confirmBtn);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('التأكيد في الحالة العادية يستدعي العملية مرة واحدة', async () => {
    const { onConfirm } = await mount({});
    const btns = [...container!.querySelectorAll('button')];
    await click(btns.find(b => b.textContent === 'تأكيد الحذف') || null);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('مغلق = لا يعرض شيئا', async () => {
    await mount({ open: false });
    expect(container!.innerHTML).toBe('');
  });
});
