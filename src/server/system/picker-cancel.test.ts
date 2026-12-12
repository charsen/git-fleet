import { describe, expect, it } from 'vitest';
import { wasPickerCancelled } from './picker-cancel.js';

describe('wasPickerCancelled', () => {
  it('macOS 的 osascript 取消、Linux 的退出码 1、被杀掉的子进程都算取消', () => {
    expect(wasPickerCancelled({ stderr: 'execution error: User canceled. (-128)' }, 'darwin')).toBe(true);
    expect(wasPickerCancelled({ code: 1 }, 'linux')).toBe(true);
    expect(wasPickerCancelled({ killed: true })).toBe(true);
    expect(wasPickerCancelled({ signal: 'SIGTERM' })).toBe(true);
  });

  it('普通错误不当作取消', () => {
    expect(wasPickerCancelled(null)).toBe(false);
    expect(wasPickerCancelled({ code: 2 }, 'linux')).toBe(false);
    expect(wasPickerCancelled({ stderr: 'zenity: command not found' }, 'darwin')).toBe(false);
  });
});
