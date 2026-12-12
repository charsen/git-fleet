import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 两处「接线型」修复的结构断言。
 *
 * 它们的行为要在真机上点出来才知道（重试弹窗里有没有勾选框、15 秒后列表有没有跟着变），
 * 而这两件事都不便宜：前者要造一次失败的操作，后者要等一个完整周期。这里守的是
 * 「线有没有接上」——漏接的后果分别是「重试静默换了策略」和「计数变了列表没变」。
 */
const source = readFileSync(fileURLToPath(new URL('./App.vue', import.meta.url)), 'utf8');

/** 取出 `async function name(...) { … }` 的函数体（按行首 `}` 收尾）。 */
function functionBody(name: string): string {
  const start = source.indexOf(`async function ${name}(`);
  if (start < 0) throw new Error(`App.vue 里找不到 ${name}，断言的前提已经不成立`);
  const end = source.indexOf('\n}\n', start);
  if (end < 0) throw new Error(`${name} 的结尾没找到，改成别的写法后要同步更新这条断言`);
  return source.slice(start, end);
}

describe('重试与静默刷新的接线', () => {
  it('操作记录里的重试带上首次操作的选项', () => {
    const body = functionBody('retryOperation');
    // 确认框里要有勾选框，否则文案写着「可勾选 rebase」而界面上没有勾选框。
    expect(body).toContain('checkboxes:');
    expect(body).toContain('id: \'use-rebase\'');
    expect(body).toContain('id: \'auto-stash\'');
    expect(body).toContain('id: \'ff-only\'');
    // 勾选结果必须真的传下去：漏传就是「用 Rebase 的人重试一次变成 merge」。
    expect(body).toContain('api.pullRepository(operation.repositoryId, { stashFirst, rebase, ffOnly })');
    expect(body).toContain('api.syncRepository(operation.repositoryId, { stashFirst, rebase, ffOnly })');
  });

  it('Pull 整合方式在单仓、重试、批量确认框里按互斥组接线', () => {
    for (const name of ['runRepositoryAction', 'retryOperation', 'runBatch']) {
      const body = functionBody(name);
      expect((body.match(/exclusiveGroup: 'pull-integration'/g) ?? []).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('后台静默刷新同时刷 Stash 与 Tag，且不动加载态', () => {
    const body = functionBody('refreshRepositoryWorkspaceInBackground');
    expect(body).toContain('loadRepositoryStashes(repository.config.id, { background: true })');
    expect(body).toContain('loadRepositoryTags(repository.config.id, { background: true })');
  });
});

describe('列表里的复制按钮', () => {
  it('点复制不会顺带打开详情抽屉', () => {
    // 这枚按钮嵌在一整行都可点击的 <tr> 里。漏掉 `.stop`，点复制会连着 `selectRepositoryFromRow`
    // 一起触发：抽屉盖住列表，用户既看不到「已复制」也看不到刚才复制的是哪一行。
    const start = source.indexOf('class="table-icon-button repo-copy-button"');
    expect(start).toBeGreaterThan(-1);
    const button = source.slice(start, source.indexOf('</button>', start));
    expect(button).toContain('@click.stop="copyRepositoryName(repository)"');
    // 复制的是这一行的名字，不是第一行、也不是当前选中的那个。
    expect(button).toContain('copyRepositoryName(repository)');
  });

  it('成功反馈留在行内，失败才走整页消息条', () => {
    const body = functionBody('copyRepositoryName');
    expect(body).toContain('copiedRepositoryId.value = repository.config.id');
    // 失败必须说出来：静默失败会让用户拿着上一次剪贴板内容去粘贴。
    const cleared = body.indexOf('actionError.value = \'\'');
    const failed = body.indexOf('actionError.value = `复制');
    expect(cleared).toBeGreaterThan(-1);
    // 清空要在真正尝试复制之前：连续复制时，上一条「复制失败」必须被这一次的成功清掉。
    // 消息按容器存放、留到下一次操作接替它，而成功分支不写消息条，不清就永远挂在那儿。
    expect(cleared).toBeLessThan(body.indexOf('await copyText'));
    expect(failed).toBeGreaterThan(cleared);
  });
});

describe('抽屉标题旁的复制按钮', () => {
  it('复制的是当前打开的这个仓库，不是某一行', () => {
    const start = source.indexOf('class="title-copy-button"');
    expect(start, '抽屉标题旁的复制按钮没找到，改结构后要同步更新这条断言').toBeGreaterThan(-1);
    const button = source.slice(start, source.indexOf('</button>', start));
    expect(button).toContain('copyRepositoryName(selectedRepository)');
    // 行内按钮用 `repository`（表格里循环出来的），这里必须是 `selectedRepository`——
    // 传错变量会复制到列表第一行或上一次选中的那个。
    expect(button).not.toContain('copyRepositoryName(repository)');
    // 复制成功要就地变勾，和列表里那颗按钮共用同一个状态位。
    expect(button).toContain('copiedRepositoryId === selectedRepository.config.id');
  });

  it('抽屉里自带播报区，不依赖列表那条', () => {
    // 抽屉打开时列表所在的 <main> 是 inert 的，读屏读不到里面那条 role="status"，
    // 只留列表那条等于「复制成功但没人告诉看不见屏幕的人」。
    const start = source.indexOf('class="title-copy-button"');
    const after = source.slice(start, start + 1600);
    expect(after).toContain('role="status"');
    expect(after).toContain('{{ copyAnnouncement }}');
  });
});

describe('抽屉底部的复制路径按钮', () => {
  it('成功反馈留在按钮上，不写整页消息条', () => {
    const start = source.indexOf('class="secondary-button" :class="{ copied: copiedPath === selectedRepository.absolutePath }"');
    expect(start, '复制路径按钮没找到，改结构后要同步更新这条断言').toBeGreaterThan(-1);
    const button = source.slice(start, source.indexOf('</button>', start));
    expect(button).toContain('copyRepositoryPath');
    expect(button).toContain("copiedPath === selectedRepository.absolutePath ? '已复制' : '复制路径'");
    const body = functionBody('copyRepositoryPath');
    expect(body).toContain('copiedPath.value = path');
    // 成功不再走整页消息条：按钮自己变勾、读屏走 copyAnnouncement。
    expect(body).not.toContain('actionMessage');
  });
});

describe('删除分支的强制确认接线', () => {
  it('按 unmerged 决定是否需要强制，而不是只看会不会丢提交', () => {
    const body = functionBody('deleteRepositoryBranch');
    // 根因：以前只按 lostCount 决定弹窗形态。「已合并到 HEAD、但没推到 upstream」的分支
    // lostCount=0，界面不给强制入口，而 Git 的 branch -d 又会拒绝，用户完全删不掉。
    expect(body).toContain('const needsForce = preview.unmerged');
    expect(body).toContain('checkboxes: needsForce');
    expect(body).toContain('force: needsForce && force.value');
    expect(body).not.toContain('checkboxes: losesCommits');
    expect(body).not.toContain('force: losesCommits && force.value');
  });
});

describe('选中文件保存到 Stash 的接线', () => {
  const schemas = readFileSync(fileURLToPath(new URL('../shared/schemas.ts', import.meta.url)), 'utf8');
  const contracts = readFileSync(fileURLToPath(new URL('../shared/contracts.ts', import.meta.url)), 'utf8');
  const stashGit = readFileSync(fileURLToPath(new URL('../server/git/stash.ts', import.meta.url)), 'utf8');
  const serverApp = readFileSync(fileURLToPath(new URL('../server/app.ts', import.meta.url)), 'utf8');
  const workspace = readFileSync(fileURLToPath(new URL('./components/RepositoryWorkspace.vue', import.meta.url)), 'utf8');

  it('服务端用文件 token 解析路径，预检与 push 带同一份 pathspec', () => {
    // 只传路径字符串会绕过状态快照复核；少写预检的 pathspec 会建出空 Stash。
    // 上限走共享常量：schema、客户端预检与按钮提示不能各写一个数字然后漂移，
    // 所以这里断言「引用常量」而不是断言常量的值——值本身可以调，引用关系不能断。
    expect(contracts).toMatch(/export const maxStashFileSelection = \d+;/);
    expect(schemas).toContain('.max(maxStashFileSelection)');
    expect(source).toContain('paths.length > maxStashFileSelection');
    expect(workspace).toContain('checkedStashPaths.length > maxStashFileSelection');
    expect(serverApp).toContain('await resolveStashPaths(id, absolutePath, input.fileIds)');
    expect(serverApp).toContain('resolveCurrentFileAction(repositoryId, fileId, currentFiles)');
    expect(stashGit).toContain("statusArgs.push('--', ...scopedPathspecs)");
    expect(stashGit).toContain("args.push('--', ...scopedPathspecs)");
    // 文件名里的 pathspec 魔法（如 (glob)*）必须按字面量处理，否则会整仓 stash。
    expect(stashGit).toContain(':(literal)');
    expect(stashGit).toContain('safeRepositoryPath(cwd, relativePath)');
  });

  it('工作区多选入口接上备份动作，并说明恢复后不会自动回到已勾选状态', () => {
    expect(workspace).toContain("emit('stashChecked', checkedStashPaths)");
    expect(source).toContain('@stash-checked="stashRepositoryFiles"');
    const body = functionBody('stashRepositoryFiles');
    expect(body).toContain('fileIds: files.map((file) => file.id)');
    expect(body).toContain('需要重新暂存');
  });
});

describe('根滚动锁的接线', () => {
  const styles = readFileSync(fileURLToPath(new URL('./styles.css', import.meta.url)), 'utf8');
  const workspaceStyles = readFileSync(fileURLToPath(new URL('./repository-workspace.css', import.meta.url)), 'utf8');
  const sessionSource = readFileSync(fileURLToPath(new URL('./components/SessionRelay.vue', import.meta.url)), 'utf8');
  const scrollLockSource = readFileSync(fileURLToPath(new URL('./scroll-lock.ts', import.meta.url)), 'utf8');

  it('滚动锁由显式 class 驱动，不再靠 :has() 猜 DOM 里的遮罩节点', () => {
    // 旧实现：html/body:has(.drawer-backdrop / .modal-backdrop / …) { overflow: hidden }。
    // 条件消失后 WKWebView 偶尔不重算，弹层关了主界面仍滚不动；开关一次详情才恢复。
    expect(styles).toContain('html.scroll-locked { overflow: hidden; overscroll-behavior: none; }');
    expect(styles).toContain('html.scroll-locked body { overflow: hidden; }');
    expect(styles).not.toMatch(/:has\([^)]*(?:drawer-backdrop|modal-backdrop|session-modal-layer|relay-detail|relay-confirm)/);
    expect(workspaceStyles).not.toContain(':has(.repo-workspace-shell)');
    expect(workspaceStyles).toContain('html.workspace-open');
  });

  it('App 与会话页都登记了滚动锁来源，详情状态单独驱动 workspace-open', () => {
    expect(source).toContain("useScrollLock('app'");
    expect(source).toContain("classList.toggle('workspace-open', open)");
    expect(sessionSource).toContain("useScrollLock('sessions'");
  });

  it('KeepAlive 停用期间的状态变化不会重新锁住主界面', () => {
    // 会话页被缓存后，设成弹层的异步回调仍可能把状态改回 true。apply 不看激活状态，
    // 切回主界面就会莫名其妙又被锁住——这正是「锁残留」最隐蔽的一种形态。
    expect(scrollLockSource).toContain('let active = true');
    expect(scrollLockSource).toContain('setScrollLock(owner, active && Boolean(locked()))');
    expect(scrollLockSource).toContain('onDeactivated(() => {');
    expect(scrollLockSource).toContain('active = false;');
  });
});
