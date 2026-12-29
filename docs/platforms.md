# 未完书局 1.10.1 跨平台试用版

迁移前在原设备导出书架 JSON，重要原图请另行下载。新设备导入 JSON 后重新配置模型密钥。设备间没有自动同步。

## Linux x86_64

Debian 或 Ubuntu 可使用软件安装器打开 Weiwan-Linux-amd64.deb，安装后从应用菜单打开未完书局。也可以解压 Weiwan-Linux-x64.tar.gz，运行其中的 `./weiwan/weiwan`。两种方式任选一种。需要 glibc 2.28 或更高版本、xdg-open 和现代浏览器。

## macOS 13.5 及以上

解压 Weiwan-Mac-Universal.zip，将未完书局.app 放入应用程序目录。包含 Intel 和 Apple 芯片运行库。试用包未进行 Developer ID 签名或公证，系统可能阻止启动。未做 Mac 实机验证。

桌面版在默认浏览器打开本机书架，仅监听回环地址。关闭所有页面后，服务通常在空闲两分钟左右退出。Linux 数据在 `$XDG_DATA_HOME/Weiwan`，默认位置为 `~/.local/share/Weiwan`。Mac 数据在 `~/Library/Application Support/Weiwan`。

## iPhone 和 iPad

Weiwan-iOS-unsigned.ipa 面向 iOS 和 iPadOS 16 及更高版本的 ARM64 设备。包含原生 WebKit 界面和设备上的 NodeMobile 服务。未签名，不能直接安装。需要使用有效的 Apple 开发签名、匹配设备及应用标识的描述文件，先签内嵌框架再签应用。未用 Xcode 或真机验证，首次测试请先使用样书。

## 构建和验证

在 Linux 上准备 Node 24、Python 3 和 Pillow、dpkg-deb、curl、Clang、ld64.lld、llvm-lipo。LLVM 指向工具目录，图标参数为正方形 PNG。构建使用临时空目录，勿将正式书库作为工作目录。

```bash
npm ci
npm run build
work=$(mktemp -d)
out="$PWD/dist/ports"
export LLVM=/path/to/llvm/bin
icon=packaging/ports/book.png
bash packaging/ports/runtime.sh "$work"
npm run build:device -- "$work/bundle"
for platform in linux mac ios
do
  python3 packaging/ports/build.py "$work" "$out" "$work/bundle" "$icon" "$platform"
done
python3 -B packaging/ports/verify.py "$work" "$out" "$work/bundle" "$icon"
```

1.10.0 在 Linux 上从 DEB 解包启动，浏览器打开操作由测试驱动代替。使用 Chromium 验证导入、章节阅读、分支、封面、备份下载、本地模拟模型和重启恢复。1.10.1 的苹果两包经过交叉编译和静态校验，包括可执行权限、架构、运行库及资源一致性。
