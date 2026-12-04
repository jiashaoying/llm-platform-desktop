# 忘记管理员密码

本文只涉及**管理后台登录**（账号 + 密码），与企业微信扫码连接上游平台无关，重置管理凭据不会影响上游令牌与租户 Key。

## 为什么没有「找回密码」入口

管理凭据只以 scrypt 哈希保存在本机状态文件 `data/state.json` 中，哈希不可反推，服务端也拿不到明文，因此无法通过邮件/短信等方式找回。网页端也不提供「重置」按钮——中转服务默认监听 `0.0.0.0`，若做成接口，局域网内任何人都能重置你的管理员账号。

所以重置方式统一为：**在本机操作状态文件**。

## 开始前：先退出桌面客户端

三种方式都要求客户端完全退出。中转服务是桌面端的子进程，运行期间会周期性把内存中的状态写回文件，你改完很可能被覆盖：

```bash
pgrep -fl "server.mjs" || echo "服务已停止"
```

看到输出为空（或「服务已停止」）即可继续。

## 状态文件位置

状态文件位于用户数据目录的 `data/state.json`，也可以在客户端「设置 → 数据与存储 → 数据目录」查看完整路径。默认位置：

| 平台 | 路径 |
| --- | --- |
| macOS | `~/Library/Application Support/LLM Platform Desktop/data/state.json` |
| Windows | `%APPDATA%\LLM Platform Desktop\data\state.json` |
| Linux | `~/.config/LLM Platform Desktop/data/state.json` |

## 方式 A：重置为「重新初始化」（推荐）

编辑 `state.json`，把 `admin` 段改为：

```json
"admin": {
  "credential": null,
  "sessions": [],
  "grants": []
}
```

保存后打开客户端，登录页会变为「初始化管理员账号」，自行填写新的账号与密码即可。

`sessions` 必须一并清空，否则旧的管理会话在到期前仍然有效。

## 方式 B：命令行直接指定账号与密码

适用于希望一步到位、不想进初始化界面的情况：

```bash
cd "$HOME/Library/Application Support/LLM Platform Desktop/data"
cp state.json state.json.bak

node -e '
const fs=require("fs"),crypto=require("crypto");
const [f,u,p]=process.argv.slice(1);
const st=JSON.parse(fs.readFileSync(f,"utf8"));
const salt=crypto.randomBytes(16).toString("hex");
const hash=crypto.scryptSync(p,salt,64).toString("hex");
st.admin??={};
st.admin.credential={username:u,salt,hash,created_at:Date.now(),updated_at:Date.now()};
st.admin.sessions=[]; st.admin.grants=[];
fs.writeFileSync(f+".tmp",JSON.stringify(st,null,2),{mode:0o600});
fs.renameSync(f+".tmp",f);
console.log("已设置管理员账号:",u);
' state.json admin '你的新密码'
```

最后一行三个参数依次是：状态文件（`state.json`）、账号（`admin`）、密码（`你的新密码`），按需替换。脚本会重写凭据、清空管理会话，并以 0600 权限原子写回。

- 哈希参数与服务端一致（scrypt、16 字节随机盐、64 字节 key），改完可直接用新账号密码登录。
- 密码写在命令行会进入 shell history。介意的话改用方式 A，登录后再到「设置 → 管理账号 → 修改登录密码」。
- Windows 下把路径换成 `%APPDATA%\LLM Platform Desktop\data`，并注意 PowerShell 的单引号与双引号转义。

## 方式 C：全部重来

删除 `state.json` 后重启客户端，等价于全新初始化。

注意这会一并丢失租户 Key、请求统计与上游登录状态，仅在不需要保留数据时使用。

## 重置后的状态

- 方式 A / B 只改管理凭据：保留租户 Key、上游令牌与服务配置，仅清空管理会话，其他设备需要重新登录。
- 方式 C 会清空全部数据。
- 改完请确认文件权限仍为 `-rw-------`（Windows 下为用户私有）：

```bash
ls -l state.json
```

如果只是**记得**当前密码想换一个，不需要动文件：直接在「设置 → 管理账号 → 修改登录密码」里改，修改后其他设备的管理会话会立即失效。
