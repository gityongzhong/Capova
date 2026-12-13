"""窗口边界回归：启动 Capova，量它的外框是否完整落在显示器工作区内。

这个必须脱离 WebView 做 —— CDP 只能看到页面视口，看不到窗口边框、任务栏和
多显示器坐标，而「一开就超出桌面」恰恰是这一层的事。

    python tools/window-bounds.py <release目录>
"""

import ctypes
import os
import subprocess
import sys
import time
from ctypes import wintypes as wt

u = ctypes.windll.user32
u.SetProcessDPIAware()

APP = "Capova"
WM_CLOSE = 0x0010
GW_OWNER = 4


class RECT(ctypes.Structure):
    _fields_ = [
        ("left", wt.LONG),
        ("top", wt.LONG),
        ("right", wt.LONG),
        ("bottom", wt.LONG),
    ]


def work_area():
    r = RECT()
    if not u.SystemParametersInfoW(0x0030, 0, ctypes.byref(r), 0):
        return (0, 0, u.GetSystemMetrics(0), u.GetSystemMetrics(1))
    return (r.left, r.top, r.right, r.bottom)


def find_window():
    """返回 (hwnd, (l, t, r, b))，只认标题正好是 Capova 的顶层可见窗口。"""
    hits = []

    @ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    def cb(hwnd, _):
        if not u.IsWindowVisible(hwnd) or u.GetWindow(hwnd, GW_OWNER) != 0:
            return True
        n = u.GetWindowTextLengthW(hwnd)
        if n <= 0:
            return True
        buf = ctypes.create_unicode_buffer(n + 1)
        u.GetWindowTextW(hwnd, buf, n + 1)
        if buf.value.strip() == APP:
            r = RECT()
            u.GetWindowRect(hwnd, ctypes.byref(r))
            if r.right - r.left > 100:  # 排掉隐藏的 0 尺寸壳窗口
                hits.append((hwnd, (r.left, r.top, r.right, r.bottom)))
        return True

    u.EnumWindows(cb, 0)
    return hits[0] if hits else None


def spawn(exe):
    return subprocess.Popen(
        [exe],
        cwd=os.path.dirname(exe),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def wait_window(seconds=20.0):
    end = time.time() + seconds
    while time.time() < end:
        hit = find_window()
        if hit:
            time.sleep(0.8)  # 等 set_size / set_position 生效
            return find_window()
        time.sleep(0.15)
    return None


def close(proc, seconds=10.0):
    """走正常关闭流程（WM_CLOSE），否则 CloseRequested 不触发、就测不到保存那步。"""
    hit = find_window()
    if hit:
        u.PostMessageW(hit[0], WM_CLOSE, 0, 0)
    try:
        proc.wait(timeout=seconds)
    except subprocess.TimeoutExpired:
        proc.kill()


fails = []


def ok(name, cond, detail=""):
    print(f"{'PASS' if cond else 'FAIL'}  {name}" + (f"  [{detail}]" if detail else ""))
    if not cond:
        fails.append(name)


def inside(rect, area):
    x1, y1, x2, y2 = rect
    ax1, ay1, ax2, ay2 = area
    # 允许 1px 的取整误差
    return x1 >= ax1 - 1 and y1 >= ay1 - 1 and x2 <= ax2 + 1 and y2 <= ay2 + 1


release = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "src-tauri/target/release")
exe = os.path.join(release, "capova.exe")
state = os.path.join(release, "数据", "window.txt")

if not os.path.exists(exe):
    print(f"找不到 {exe}")
    sys.exit(1)

area = work_area()
print(f"工作区 {area}  屏幕 {u.GetSystemMetrics(0)}x{u.GetSystemMetrics(1)}")

# 1) 全新启动：没有历史记录，应该居中且不越界
if os.path.exists(state):
    os.remove(state)
p = spawn(exe)
hit = wait_window()
ok("首启动拿到窗口", hit is not None)
first = None
if hit:
    first = hit[1]
    ok("首启动不超出工作区", inside(first, area), f"{first}")
    ww, wh = first[2] - first[0], first[3] - first[1]
    ok("首启动尺寸合理", ww >= 600 and wh >= 400, f"{ww}x{wh}")
    ax1, ay1, ax2, ay2 = area
    ok("首启动水平居中", abs((first[0] - ax1) - (ax2 - first[2])) <= 60,
       f"左 {first[0] - ax1} 右 {ax2 - first[2]}")
    ok("首启动垂直居中", abs((first[1] - ay1) - (ay2 - first[3])) <= 60,
       f"上 {first[1] - ay1} 下 {ay2 - first[3]}")
close(p)

# 2) 关掉后应该把几何记下来
time.sleep(0.8)
ok("关闭时写出 window.txt", os.path.exists(state))
saved = open(state, encoding="utf-8").read().strip() if os.path.exists(state) else ""
ok("window.txt 是四个数", len(saved.split()) == 4, saved)

# 3) 再启动：沿用上次位置
if first:
    p = spawn(exe)
    hit2 = wait_window()
    ok("二次启动拿到窗口", hit2 is not None)
    if hit2:
        r2 = hit2[1]
        ww, wh = r2[2] - r2[0], r2[3] - r2[1]
        ok("二次启动尺寸一致", abs(ww - (first[2] - first[0])) <= 2 and abs(wh - (first[3] - first[1])) <= 2,
           f"{ww}x{wh}")
        ok("二次启动位置一致", abs(r2[0] - first[0]) <= 2 and abs(r2[1] - first[1]) <= 2, f"{r2}")
    close(p)
    time.sleep(0.8)

# 4) 越界坐标要被拉回来（模拟换显示器 / 拔掉副屏后留下的旧坐标）
open(state, "w", encoding="utf-8").write("1280 840 3000 1600")
p = spawn(exe)
hit3 = wait_window()
ok("越界坐标仍能启动", hit3 is not None)
if hit3:
    ok("越界坐标被拉回工作区", inside(hit3[1], area), f"{hit3[1]}")
close(p)
time.sleep(0.8)

# 4b) 上次用大屏、这次换小屏：尺寸也得压回工作区，不能顶着屏幕外沿
open(state, "w", encoding="utf-8").write("3200 2000 0 0")
p = spawn(exe)
hit5 = wait_window()
ok("超大尺寸仍能启动", hit5 is not None)
if hit5:
    ok("超大尺寸被压进工作区", inside(hit5[1], area), f"{hit5[1]}")
close(p)
time.sleep(0.8)

# 5) 畸形文件不能让程序打不开
open(state, "w", encoding="utf-8").write("abc")
p = spawn(exe)
hit4 = wait_window()
ok("坏文件仍能启动", hit4 is not None)
if hit4:
    ok("坏文件时窗口正常", inside(hit4[1], area), f"{hit4[1]}")
close(p)

# 收尾：删掉测试留下的几何，用户下次开就是默认居中
if os.path.exists(state):
    os.remove(state)

print()
if fails:
    print(f"失败 {len(fails)} 项：" + "、".join(fails))
    sys.exit(1)
print("ALL PASS")
