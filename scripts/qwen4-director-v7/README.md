# Qwen4-35B-A3B V7.2 双脑导演微调推理服务

本目录提供 **V7.2 云端推理服务（默认合并 V7 `checkpoint-epoch4` BF16 LoRA 演出台本脑，可选同时挂载原生未合并 `Qwen4-35B-A3B` 编剧脑）** 的云端一键启动脚本，向本地 `mimo-short-video-director` 暴露标准 OpenAI 兼容 SSE 流式接口（`/v1/chat/completions`）。本地导演台配置 `GEMINI_API_KEY` 时默认使用 `qwen4-director-v7-gemini4-hybrid`（Stage-1 走 Gemini 4 + Stage-2 走本云端 V7 LoRA 服务），详见 [V7.2 接入说明](../../docs/qwen4-director-v7-integration-2026-12-12.md)。

## 1. 本地权重备份位置

- V7 Split-Mode BF16 LoRA 归档包（`r=32, alpha=64, epoch=4, val_pure_comedy=1.5546`）：
  `reports/model-backups-2026-12-12/qwen4-35b-v7-split-mode-lora.tar.gz`（约 `101 MB`）

## 2. 在新显卡上启动

使用带 V7 权重的私有版 `one_click_cloud_turbo_cell.py`，约 134 MiB。它包含服务代码和第 4 轮 LoRA，包含私有训练成果，请勿公开分享。仓库中同名的小文件只包含服务代码，供已有权重或远程推送的场景使用。

1. 选择空闲的 A100 或 H100 80 GB，使用预装 CUDA PyTorch 的 Linux 镜像。建议选高内存实例，预留 130 GB 以上磁盘。新实例要联网下载约 114 GB 底模。
2. 只上传私有版到 Colab 的 `/content`，然后运行下面这行。保持单元格运行。

   ```python
   %run /content/one_click_cloud_turbo_cell.py
   ```

   AutoDL 或 RunPod 可以在上传目录执行 `python3 one_click_cloud_turbo_cell.py`。
3. 等待 `V7 READY`。启动器检查 LoRA 哈希、底模清单和处理器，然后进行短文本生成预热，并检查隧道健康及鉴权。默认先试 Turbo INT8。子进程启动失败时会重新以 BF16 加载一次。直接指定 BF16 可在执行前设置 `DIRECTOR_V7_INT8_FULL_GPU=0`。两种模式的日志分别在工作目录下的 `v7-turbo.log` 和 `v7-bf16.log`。
4. 使用本次生成的 `director_v7_tunnel.json`。浏览器若未收到文件，可从 Colab 左侧文件栏的 `/content/qwen4-35b/` 或控制台提示的工作目录下载。核对 `baseUrl` 与本次打印的地址一致。密钥只保存在凭证文件中。新隧道要在本地重新接入，云端脚本不会修改 Mac 上的配置。默认按已合并的 V7 模式运行，需纯底模切换时在运行前设置 `DIRECTOR_V7_LORA_ONLY_MERGED=0`。

### 从源码重新打包

修改 `colab_start_server_cell.py` 或 `serve_dual_brain.py` 后，在本目录运行下面的命令。指定的私有输出目录应在仓库之外。构建会校验第 1 节的备份并同步仓库中的轻量版。换用其他训练批次时需要更新备份校验值及对应的模型检查。

```bash
python3 build_cloud_boot.py --bundle "$PRIVATE_OUTPUT_DIR"
python3 "$PRIVATE_OUTPUT_DIR/one_click_cloud_turbo_cell.py" --verify-only
python3 -m unittest -v test_cloud_boot
```

## 3. 方式 B：AutoDL / RunPod 常驻部署

- **单卡 80GB A100 / H800（CPU-PLE 卸载，无需双卡，支持精确 `min_think` 与 `prefill_after_think`）**：
  ```bash
  DIRECTOR_V7_API_KEY="自定义密钥" MODE=ple80 bash scripts/qwen4-director-v7/vllm_start.sh
  ```
- **双卡 A100 80GB（`TP_SIZE=2`）或单卡 H200 141GB（vLLM Multi-LoRA 常驻高并发）**：
  ```bash
  DIRECTOR_V7_API_KEY="自定义密钥" TP_SIZE=2 MODE=vllm bash scripts/qwen4-director-v7/vllm_start.sh
  ```
- 将 AutoDL / RunPod 映射出的公网或 SSH 隧道地址填入本地 `.env` 的 `DIRECTOR_V7_BASE_URL=http://127.0.0.1:8000/v1`，随时切换，无需改动任何业务代码。

## 使用共享云盘

在已获只读共享的 Google 账号中打开专用目录里的 `Qwen4-V7-Start.ipynb`，用 Colab 运行唯一代码格。请选择空闲的 80 GB GPU，留出 130 GB 以上磁盘空间。首次使用或换运行时可能需要确认 Google 账号授权。Drive API 按目录 ID 读取，无需把文件复制到自己的云盘。已挂载并能直接看到目录时也可复用挂载。

入口在运行时本地验证 V7 归档和启动器。基座齐全时校验固定版本的 55 个文件，再从本机磁盘加载。缓存不全时仍可从 Hugging Face 下载。依赖包放在 wheels，pip 仍可能联网补充不同 Python 或 CUDA 环境的依赖。连接凭据仅保存在临时实例，由当前用户下载，不要保存到共享文件夹。共享的启动笔记本只作入口，请勿把私人输出保存到原件中。

执行 `python3 -B build_cloud_boot.py --drive /path/to/staging` 可生成轻量脚本和 Colab 入口。将两者及已验证的 V7 归档放到同一共享目录。根目录的 `model/` 和 `wheels/` 由主账号维护。目录所有者可在 CPU Colab 中使用 `seed_drive_api.py`、`drive_start.py` 和 `qwen4_snapshot.json` 填充基座。每个文件单独验证，遇到同名不同内容会停止。已验证的大文件在下一次运行会跳过。
