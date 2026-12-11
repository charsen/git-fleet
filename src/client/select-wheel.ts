/**
 * 下拉弹层里的滚轮该由谁消费。
 *
 * 弹层是就地绝对定位的浮层，滚轮没有边界：列表滚到底后浏览器把**剩余**滚动交给页面，
 * 而页面滚动又会按设计关掉下拉（SelectMenu 在 document 捕获阶段监听 scroll）。用户看到
 * 的就是「滚两下下拉没了，页面还跟着跑了一截」——在数据分析页的「仓库范围」这种长列表
 * 上最容易撞到。
 *
 * 结论只有两种：
 * - `native`：这次滚轮交给浏览器，保留列表自己的惯性和平滑滚动；
 * - `manual`：吃掉事件，由调用方按像素滚动列表（不足一屏、已到边界，或指针落在固定
 *   头部/底部这些不属于列表的区域）。不能只判「当前是否到底」：一次 delta 大于剩余
 *   可滚距离时，浏览器会把超出部分链给页面，所以「这次滚完会不会越界」也要一起判。
 */
export type WheelScrollAction = 'native' | 'manual';

export function resolveWheelScroll(input: {
  /** 已经换算成像素的滚动量；正数向下。 */
  step: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  /** 指针是否落在真正滚动的列表上（多选时搜索/全选/按钮区不在列表里）。 */
  pointerInsideScroller: boolean;
}): WheelScrollAction {
  const { step, scrollTop, scrollHeight, clientHeight, pointerInsideScroller } = input;
  // 纯横向滚轮不归这里管：弹层没有横向滚动，放行也不会带走页面。
  if (step === 0) return 'native';
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  // 内容一屏放得下（或只差 1px 的取整误差）：没有可滚的列表，只能吃掉。
  if (maxScroll <= 1) return 'manual';
  if ((step < 0 && scrollTop <= 0) || (step > 0 && scrollTop >= maxScroll - 1)) return 'manual';
  // 固定头部 / 底部不是滚动容器，放行会直接落到页面上，所以由我们代滚列表。
  if (!pointerInsideScroller) return 'manual';
  const next = scrollTop + step;
  // 这一下会撞到边界：放行就会把多出来的部分链给页面，改成自己贴边。
  if (next <= 0 || next >= maxScroll) return 'manual';
  return 'native';
}
