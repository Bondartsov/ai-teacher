// @vitest-environment jsdom

/**
 * BranchIcon: эмодзи из БД рисуются текстом в span, lucide-имя — SVG,
 * пустое/неизвестное/ASCII-имя ("??") — fallback Sparkles.
 */

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BranchIcon } from './BranchIcon';

afterEach(cleanup);

describe('BranchIcon', () => {
  it("эмодзи '🧠' рендерит текст 🧠 и не содержит <svg>", () => {
    const { container } = render(<BranchIcon name="🧠" />);
    const span = container.querySelector('span');
    expect(span?.textContent).toBe('🧠');
    expect(container.querySelector('svg')).toBeNull();
  });

  it("lucide-имя 'code' рендерит svg", () => {
    const { container } = render(<BranchIcon name="code" />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('span')).toBeNull();
  });

  it('неизвестное имя → svg (Sparkles fallback)', () => {
    const { container } = render(<BranchIcon name="unknown-icon" />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('span')).toBeNull();
  });

  it("имя с пробелами ' 🧠 ' рендерит обрезанный текст 🧠", () => {
    const { container } = render(<BranchIcon name=" 🧠 " />);
    const span = container.querySelector('span');
    expect(span?.textContent).toBe('🧠');
    expect(container.querySelector('svg')).toBeNull();
  });

  it("'1️⃣' (keycap) определяется как эмодзи", () => {
    const { container } = render(<BranchIcon name="1️⃣" />);
    const span = container.querySelector('span');
    expect(span?.textContent).toBe('1️⃣');
    expect(container.querySelector('svg')).toBeNull();
  });

  it("'??' (ASCII) не считается эмодзи → svg fallback", () => {
    const { container } = render(<BranchIcon name="??" />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('span')).toBeNull();
  });

  it('эмодзи-ветка имеет aria-hidden=true и focusable=false', () => {
    const { container } = render(<BranchIcon name="🧠" />);
    const span = container.querySelector('span');
    expect(span?.getAttribute('aria-hidden')).toBe('true');
    expect(span?.getAttribute('focusable')).toBe('false');
  });

  it('size не попадает атрибутом в DOM у span, а становится fontSize', () => {
    const { container } = render(<BranchIcon name="🧠" size={20} />);
    const span = container.querySelector('span');
    expect(span?.hasAttribute('size')).toBe(false);
    expect(span?.style.fontSize).toBe('20px');
    expect(span?.style.lineHeight).toBe('1');
  });

  it('className и style сохраняются у эмодзи-ветки', () => {
    const { container } = render(
      <BranchIcon name="🧠" className="bn-icon" style={{ color: 'red' }} />,
    );
    const span = container.querySelector('span');
    expect(span?.className).toBe('bn-icon');
    expect(span?.style.color).toBe('red');
    expect(span?.style.lineHeight).toBe('1');
  });

  it.each(['__proto__', 'constructor'])(
    "'%s' не читает прототип ICONS → svg Sparkles fallback без предупреждений",
    (name) => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { container } = render(<BranchIcon name={name} />);
      const svg = container.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute('class')).toContain('lucide-sparkles');
      expect(container.querySelector('span')).toBeNull();
      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    },
  );

  it('пустое, пробельное и отсутствующее имя → svg fallback', () => {
    const empty = render(<BranchIcon name="" />);
    expect(empty.container.querySelector('svg')).not.toBeNull();
    empty.unmount();

    const blank = render(<BranchIcon name="   " />);
    expect(blank.container.querySelector('svg')).not.toBeNull();
    blank.unmount();

    const missing = render(<BranchIcon />);
    expect(missing.container.querySelector('svg')).not.toBeNull();
  });
});
