# TuneFlow - Music Downloader

TuneFlow 是一个轻量的桌面音乐下载器。首页只保留一条主流程：

1. 输入歌曲名或粘贴平台链接。
2. 选择搜索来源。
3. 将歌曲保存到本地下载目录。

播放器、歌单、本地音乐库和视频渲染不再加载到桌面首页，减少前端脚本、DOM 和启动时的运行开销。

## Cookie 登录

需要登录权限的音源仍然使用本机 Cookie：

- 打开“设置 Cookie”，可以手动粘贴 Cookie。
- 网易云音乐、QQ 音乐、微信、酷狗、汽水和 Bilibili 的扫码入口保持可用。
- QR 登录成功后，服务端会写入当前 Cookie 管理器；重启应用后继续使用。
- Cookie 只保存在当前机器，不通过 TuneFlow 自己的服务转发。

## 核心版本

当前 music-lib 已对齐上游 main 的最新提交：

b299302e3163765d3efcc9df592700b41867c3d8

该提交更新了 QQ 歌单 ID 解析和相关测试。仓库依赖版本记录在 go.mod 中。

## 本地构建

环境要求：Go 1.25 或更高版本。

### macOS

~~~bash
go build -trimpath -ldflags="-s -w" -o music-dl-desktop ./desktop_go
./music-dl-desktop
~~~

### Windows

在 Windows runner 或 Windows 主机执行：

~~~bat
go install github.com/tc-hib/go-winres@latest
go generate ./...
go-winres make --in winres\desktop_go.winres.json
move rsrc_windows_386.syso desktop_go\
move rsrc_windows_amd64.syso desktop_go\
go build -trimpath -ldflags="-H windowsgui -s -w" -o music-dl-desktop-go.exe ./desktop_go
~~~

### Web 服务

~~~bash
go run ./cmd/music-dl web
~~~

桌面版默认使用 http://127.0.0.1:37777/music/。Web 模式默认使用 http://localhost:8080/music/。

## 发布构建

.github/workflows/release.yml 已提供以下桌面产物：

- macOS Intel 和 Apple Silicon：.app、.dmg、.pkg
- Windows x64：.zip

推送 v* 标签或手动触发 Release workflow 后构建。Windows 构建必须在 Windows runner 上验证，不能用 macOS 交叉编译结果代替。

## 运行数据

下载目录、文件名模板和 Cookie 设置通过现有配置存储持久化。默认下载目录是 data/downloads，默认文件名模板是 {name} - {artist}。

## 致谢与许可

本仓库基于 [guohuiyuan/go-music-dl](https://github.com/guohuiyuan/go-music-dl) 二次开发，核心音乐库来自 [guohuiyuan/music-lib](https://github.com/guohuiyuan/music-lib)。

项目遵循 [AGPL-3.0](LICENSE)。
