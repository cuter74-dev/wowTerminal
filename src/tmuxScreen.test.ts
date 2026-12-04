// tmux 세션 알아채기의 판별·맞추기 시험 (#202).
import { describe, expect, it, vi } from "vitest";
import {
  isSafeTmuxName,
  matchTmuxSession,
  resolveTmuxSession,
  tmuxLeftMarker,
  tmuxStatusLine,
} from "./tmuxScreen";

const NAMES = ["chatcode", "hermes", "makeaiment", "mrs", "mscBlog", "screw", "movieProject", "0"];

describe("tmuxStatusLine", () => {
  it("맨 아래 줄의 기본 상태줄을 찾는다", () => {
    const lines = ["claude 화면", "", '[mrs] 0:claude*                     "devbox" 16:22 04-Dec-26'];
    expect(tmuxStatusLine(lines)).toBe(lines[2]);
  });
  it("status-position top이면 맨 위 줄", () => {
    expect(tmuxStatusLine(["[0] 0:bash*", "$ "])).toBe("[0] 0:bash*");
  });
  it("창 목록이 없거나 [로 시작하지 않으면 아니다", () => {
    expect(tmuxStatusLine(["", "-- INSERT --"])).toBeNull();
    expect(tmuxStatusLine(["", "[No Name]"])).toBeNull();
    expect(tmuxStatusLine(["", "user@host:~$ "])).toBeNull();
  });
});

describe("matchTmuxSession", () => {
  it("[이름]이면 그 이름", () => {
    expect(matchTmuxSession("[mrs] 0:claude*", NAMES)).toBe("mrs");
    expect(matchTmuxSession("[0] 0:bash*", NAMES)).toBe("0");
  });
  it("기본 10칸으로 잘린 긴 이름은 겹치는 세션이 하나면 그 이름", () => {
    // status-left "[movieProject] "가 10칸으로 잘리고 바로 창 목록이 붙는다.
    expect(matchTmuxSession("[movieProj0:claude*", NAMES)).toBe("movieProject");
    expect(matchTmuxSession("[makeaimen0:claude*", NAMES)).toBe("makeaiment");
  });
  it("앞부분이 같은 세션이 둘이면 모른다", () => {
    expect(matchTmuxSession("[project-a0:bash*", ["project-alpha", "project-amber"])).toBeNull();
  });
  it("목록에 없는 이름이나 너무 짧게 겹치면 아니다", () => {
    expect(matchTmuxSession("[other] 0:bash*", NAMES)).toBeNull();
    expect(matchTmuxSession("[ch0:bash*", NAMES)).toBeNull();
    // "mrs" 전체가 겹쳤는데 ]가 없다 — 더 긴 다른 이름이다.
    expect(matchTmuxSession("[mrsX] 0:bash*", NAMES)).toBeNull();
  });
});

describe("tmuxLeftMarker", () => {
  it("분리·끝남 표시를 찾는다", () => {
    expect(tmuxLeftMarker(["old", "[detached (from session mrs)]", "user@host:~$ "])).toBe(true);
    expect(tmuxLeftMarker(["[exited]", "$ ", "", ""])).toBe(true);
    expect(tmuxLeftMarker(["[server exited]", "$ "])).toBe(true);
    expect(tmuxLeftMarker(["[lost tty]"])).toBe(true);
  });
  it("평범한 출력은 아니다", () => {
    expect(tmuxLeftMarker(["[1]+  Done   sleep 1", "$ "])).toBe(false);
    expect(tmuxLeftMarker(["echo [detached]x", "$ "])).toBe(false);
  });
});

describe("resolveTmuxSession", () => {
  it("기억한 이름과 맞으면 서버에 묻지 않는다", async () => {
    const list = vi.fn(async () => NAMES);
    expect(await resolveTmuxSession("[mrs] 0:claude*", "mrs", list)).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });
  it("새 세션이면 서버 목록과 맞춘 이름", async () => {
    const list = vi.fn(async () => NAMES);
    expect(await resolveTmuxSession("[movieProj0:claude*", "mrs", list)).toBe("movieProject");
    expect(list).toHaveBeenCalledTimes(1);
  });
  it("목록을 못 받거나 맞는 게 없으면 null", async () => {
    expect(await resolveTmuxSession("[mrs] 0:x", null, async () => null)).toBeNull();
    expect(await resolveTmuxSession("[mrs] 0:x", null, async () => { throw new Error("x"); })).toBeNull();
    expect(await resolveTmuxSession("[No Name] 0:0", null, async () => NAMES)).toBeNull();
  });
  it("명령에 넣을 수 없는 이름은 버린다", async () => {
    expect(isSafeTmuxName("my.session")).toBe(false);
    expect(await resolveTmuxSession("[my.session] 0:x", null, async () => ["my.session"])).toBeNull();
  });
});
