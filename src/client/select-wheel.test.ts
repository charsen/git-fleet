import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveWheelScroll } from './select-wheel';

/** 53 个仓库、弹层 246px 高的一屏：内容 299px，还能再滚 53px。 */
const scrolling = { scrollTop: 0, scrollHeight: 299, clientHeight: 246, pointerInsideScroller: true };

describe('下拉弹层的滚轮归属', () => {
  it('指针在列表里、还没到边界时交给浏览器，保留原生滚动', () => {
    expect(resolveWheelScroll({ ...scrolling, step: 40 })).toBe('native');
  });

  it('列表一屏放得下时直接吃掉滚轮，不能落到页面上', () => {
    expect(resolveWheelScroll({ ...scrolling, scrollHeight: 220, step: 120 })).toBe('manual');
  });

  it('已经在底部还继续向下滚时吃掉，避免链给页面', () => {
    expect(resolveWheelScroll({ ...scrolling, scrollTop: 53, step: 120 })).toBe('manual');
  });

  it('已经在顶部还继续向上滚时吃掉', () => {
    expect(resolveWheelScroll({ ...scrolling, scrollTop: 0, step: -120 })).toBe('manual');
  });

  it('这一下会越过底部时也吃掉，否则浏览器会把超出部分链给页面', () => {
    // 只剩 20px 可滚，一次 120px：放行的话页面会滚走 100px，滚动监听随即关掉下拉。
    expect(resolveWheelScroll({ ...scrolling, scrollTop: 33, step: 120 })).toBe('manual');
  });

  it('这一下会越过顶部时也吃掉', () => {
    expect(resolveWheelScroll({ ...scrolling, scrollTop: 20, step: -120 })).toBe('manual');
  });

  it('指针落在固定头部（搜索/全选/按钮）时由我们代滚列表', () => {
    expect(resolveWheelScroll({ ...scrolling, step: 40, pointerInsideScroller: false })).toBe('manual');
  });

  it('纯横向滚轮放行，弹层没有横向滚动，不会带走页面', () => {
    expect(resolveWheelScroll({ ...scrolling, step: 0 })).toBe('native');
  });

  it('正好贴到底时自己贴边，不把最后 1px 的余量交给浏览器', () => {
    // 取整误差下「刚好」和「差一点」分不开，统一按贴边处理，结果都是停在底部。
    expect(resolveWheelScroll({ ...scrolling, scrollTop: 0, step: 53 })).toBe('manual');
  });
});

/**
 * 判定对了也可能没接上：漏掉模板上的 @wheel，或者 CSS 里少了兜底的 contain，
 * 真机上又会滚到背后的页面。真机验收脚本只跑一个场景，这里守住接线本身。
 */
describe('下拉弹层的滚轮接线', () => {
  const component = readFileSync(fileURLToPath(new URL('./components/SelectMenu.vue', import.meta.url)), 'utf8');
  const styles = readFileSync(fileURLToPath(new URL('./styles.css', import.meta.url)), 'utf8');

  it('弹层的滚轮接到判定上，并把「手动滚」落到列表', () => {
    expect(component).toContain('@wheel="handlePopoverWheel"');
    expect(component).toContain('const scroller = wheelScroller();');
    expect(component).toContain('resolveWheelScroll({');
  });

  it('两个滚动容器都声明 overscroll-behavior: contain 兜底', () => {
    expect(styles).toMatch(/\.select-menu-options \{[^}]*overscroll-behavior: contain/);
    expect(styles).toMatch(/\.select-menu-multiple-list \{[^}]*overscroll-behavior: contain/);
  });
});
