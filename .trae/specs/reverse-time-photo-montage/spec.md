# “逆转时间公式”照片电影复刻与交接 Spec

## 目标

使用本人照片/视频制作约 19.2 秒、4:3 的情绪短片：开场蓝白大字与人物、6.7 秒闪白转场、照片空间漂浮、人物近景/全景剪辑、结尾重要照片清晰浮现。第二条参考片末尾的定档广告不模仿、不保留。

默认正式规格：1440×1080、30 fps、H.264/yuv420p + AAC 48 kHz 立体声；先做低清 Animatic，确认后再渲染高清。用户已同意真实素材不足时可考虑 AI 人物补镜，但付费生成、具体镜头和费用必须另行确认。

## 调研结论

- 参考 1：抖音作品 `7586621210928090417`，19.77 秒，作者“拾芥”。0–7 秒为人物与大标题，之后进入深蓝照片空间，近景/全景交替。
- 参考 2：抖音作品 `7713983340760667323`，20.64 秒，作者“邢昭林”。开场结构相似，中段为浅/蓝背景照片飞散，19.4 秒后为定档广告，正式版不采用。
- 两条视频均可通过浏览器播放页取得公开视频地址；`yt-dlp 2026.11.23` 直接解析需要新的访客 Cookie。未绕过登录、验证码或安全限制。
- 抖音开放平台 CLI 的已核实公开能力主要是授权、数据、发布、评论/消息及 AI 分身等；未确认其提供通用公开视频无水印下载能力，因此不是必要依赖。
- LibTV CLI 与 updream 适合 AI 图生视频/文生视频和分镜生产，不是本地剪辑或照片模板的必需品。当前阶段不安装、不登录、不购买额度。
- 核心是后期排版、剪辑、照片运动、转场、字幕和声音，不应默认整条 AI 生成。参考片后半段究竟是实拍还是 AI，仅凭压缩网页视频不能可靠判定。

## 工程分工

- `codecut/`：已有素材探测、转码、剪切、多轨、字幕、预览、任务和诊断；本轮没有修改其源码。
- `time-montage/`：新增的确定性 Canvas 模板，补足 codecut 不具备的关键帧排版、三维照片云、景深和固定轨迹。
- `timeline.json`：输出、镜头、标题、字幕时间、照片、转场、结尾、音频和调色配置。
- `copy.json`：主文案与底部字幕。
- `build/prepare_assets.py`：只读取原始素材，生成 EXIF 修正/转码文件、联系表和 `config/assets.manifest.json`，不自动决定镜头。
- `build/capture.py`：通过 `window.__seek(t)` 逐帧截图；本地 HTTP 服务支持视频 Range 请求。
- `build/make_placeholders.py`：生成明确标注的原创占位人物、抽象照片和临时配乐，仅用于无真实素材时的技术验证。
- `build/encode.sh`：检查音频和帧数，按配置混合音频并输出 MP4。

## 重跑命令

在仓库根目录执行：

```bash
python3.12 -m venv /tmp/time-montage-venv
/tmp/time-montage-venv/bin/pip install -r time-montage/build/requirements.txt
/tmp/time-montage-venv/bin/python -m playwright install chromium
# Linux 若缺系统库，由管理员安装 Chromium 依赖；也可设置 CHROME_PATH。

cd time-montage
/tmp/time-montage-venv/bin/python build/make_placeholders.py
/tmp/time-montage-venv/bin/python build/capture.py --width 480 --height 360 --fps 15 --name animatic
FPS=15 bash build/encode.sh animatic
```

输出：`out/animatic.mp4`。高清试帧：

```bash
/tmp/time-montage-venv/bin/python build/capture.py \
  --width 1440 --height 1080 --keyframes 3.1,4.8,17.2 --out out/keyframes --format png
```

真实素材放入 `assets/input/` 后：

```bash
/tmp/time-montage-venv/bin/python build/prepare_assets.py --normalize
```

查看 `out/qa/asset_sheets/` 和 manifest，选定人物源入点、照片重要度、音乐切点，再更新 `timeline.json` 与 `copy.json`。真实 Animatic 锁定后才使用 `WIDTH=1440 HEIGHT=1080 FPS=30` 渲染正式版；当前 `capture.py` 的宽高参数需与 4:3 输出一致。

## 素材要求

1. 人物：1–3 段、总计 10–30 秒视频，或 5–10 张正面/侧面/半身/全身照片。拿照片、回头、转身、伸手、低头/抬眼等动作最有用。
2. 回忆照片：8–20 张，建议至少 1200 px 宽；标出 3–5 张最重要照片。
3. 音乐：用户提供完整音频；未提供时只能使用内部临时音轨，公开发布前确认授权。
4. 文案：默认“我会找到 / 逆转时间 / 的公式 / 然后回到 / 你身边”，可替换称呼和最后一句。

## 验收标准

- 正式版：1440×1080 / 30 fps，时长与锁定时间轴误差不超过 1 帧，H.264 + AAC 48 kHz 立体声，可完整解码。
- 主文案无缺字、乱码、出界或被人物完全遮挡；第二句“你 / 身边”完整可读。
- 至少 8 张不同照片在中段可辨认，结尾 3–5 张重要照片清晰，不持续遮挡眼睛、脸或字幕。
- 近景/全景或不同裁切形成节奏，转场无多余黑帧、夹帧；真实抠像如使用需连续检查边缘。
- 不含参考片完整片段、作者水印、片名、定档日期或广告。
- 音画同步，无削波、异常长静音或生硬切断；输出预览、联系表和可重放配置。
- 独立复核通过；不自动发布抖音，不保存账号密码、Cookie 或密钥。

## 当前状态与交接边界

已完成：模板源码、配置、素材索引、占位生成器、逐帧渲染、编码脚本；恢复版已输出 19.2 秒低清样片和三张关键帧，完整解码通过。

未完成：用户真实素材选镜、真实版节奏锁定、真实人物抠像/调色、1440×1080/30 fps 正式整片与最终音画验收。

2026-12-04 环境重置曾清除首轮未提交代码和临时视频；当前源码为根据已验证实现恢复的版本，并已重新跑通关键帧、完整样片与解码。媒体文件和逐帧序列不进入 Git，通过飞书交接包保存。
