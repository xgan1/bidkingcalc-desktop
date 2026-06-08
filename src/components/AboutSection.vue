<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import {
  applyOcrEnginePreference,
  fetchOcrEngineStatus,
  formatActiveOcrLabel,
  OCR_ENGINE_LABELS,
  type OcrEnginePreference,
  type OcrEngineStatus,
} from '../utils/ocrEngine';

const isDev = import.meta.env.DEV;
const ocrStatus = ref<OcrEngineStatus | null>(null);
const ocrBusy = ref(false);
const ocrMessage = ref('');

async function refreshOcrStatus() {
  ocrStatus.value = await fetchOcrEngineStatus();
}

async function switchOcrMode(mode: OcrEnginePreference) {
  ocrBusy.value = true;
  ocrMessage.value = '';
  try {
    ocrStatus.value = await applyOcrEnginePreference(mode);
    ocrMessage.value = '已切换。请再截屏或上传一张图，才会用新模型识别。';
  } catch (e) {
    ocrMessage.value = e instanceof Error ? e.message : String(e);
  } finally {
    ocrBusy.value = false;
  }
}

onMounted(async () => {
  if (!isDev) return;
  window.addEventListener('bidkingcalc-ocr-engine-changed', refreshOcrStatus);
  try {
    await refreshOcrStatus();
  } catch (e) {
    ocrMessage.value = e instanceof Error ? e.message : String(e);
  }
});

onUnmounted(() => {
  if (!isDev) return;
  window.removeEventListener('bidkingcalc-ocr-engine-changed', refreshOcrStatus);
});
</script>

<template>
  <section class="inner-section about-page">
    <h2>说明与使用建议</h2>

    <h3>这是什么？</h3>
    <p>
      本程序是<strong>竞拍之王计算器 · 桌面版</strong>：在 Windows 本机运行。局内买完情报道具后，根据读数<strong>反推藏品数量</strong>并<strong>粗算价值</strong>。
      右侧<strong>悬浮助手</strong>可截屏，用 OCR 自动填入石油王表单。数据不出本机。
    </p>
    <p>作者：<strong>B 站 tim561</strong>。源码可公开审计。</p>

    <h3>桌面版 vs 网页版</h3>
    <div class="about-table-wrap">
      <table class="about-table">
        <thead>
          <tr>
            <th></th>
            <th>桌面版（本程序）</th>
            <th>网页版</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>使用方式</td>
            <td>安装 exe</td>
            <td>浏览器打开</td>
          </tr>
          <tr>
            <td>截屏 + OCR 助手</td>
            <td>有</td>
            <td>无，以手填为主</td>
          </tr>
          <tr>
            <td>在线地址</td>
            <td>—</td>
            <td>
              <a href="https://bidkingcalc.com/" target="_blank" rel="noopener noreferrer">bidkingcalc.com</a>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <h3>识别与推算</h3>
    <ul>
      <li><strong>截图识字：</strong>PP-OCRv5 Mobile，本机运行，不上传图片。</li>
      <li><strong>填表规则：</strong>TypeScript 正则解析游戏文案，不是 ChatGPT，也不是云端大模型。</li>
      <li><strong>价值推算：</strong>与网页版相同的数学逻辑。</li>
    </ul>
    <p class="about-note">
      正式安装包使用<strong>压缩包 ONNX</strong>（约 240 MB）。它与完整 Paddle 包用的是同一档模型，<strong>识别速度差别不大</strong>（通常每张图零点几秒）；
      主要好处是<strong>安装体积小</strong>、<strong>不用装 Python</strong>。若你觉得两种速度差不多，这是正常现象。
    </p>

    <div v-if="isDev" class="ocr-dev-panel">
      <div class="ocr-dev-head">
        <h3>识别图形模型切换</h3>
        <span class="ocr-dev-badge">仅开发版可用</span>
      </div>
      <p>
        这里只在 <code>npm run tauri:dev</code> 时出现，用来对比<strong>压缩包</strong>和<strong>完整包 Paddle</strong>谁认字更准。
        发版后的 exe <strong>不能切换</strong>，固定用压缩包。
      </p>
      <ul class="ocr-dev-hints">
        <li>点下面按钮切换；或按 <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>O</kbd> 循环切换。</li>
        <li>切换后需<strong>再截屏 / 上传一张图</strong>，下方「当前运行」才会更新。</li>
        <li>完整包需本机已配置 <code>.venv-ocr-eval</code>，否则只能选压缩包。</li>
      </ul>
      <div class="ocr-dev-actions">
        <button
          v-for="mode in (['auto', 'rapid', 'paddle'] as OcrEnginePreference[])"
          :key="mode"
          type="button"
          class="ocr-dev-btn"
          :class="{ active: ocrStatus?.preference === mode }"
          :disabled="ocrBusy"
          @click="switchOcrMode(mode)"
        >
          {{ OCR_ENGINE_LABELS[mode] }}
        </button>
      </div>
      <p v-if="ocrStatus" class="ocr-dev-meta">
        当前选择：<strong>{{ OCR_ENGINE_LABELS[ocrStatus.preference] }}</strong><br />
        压缩包是否就绪：{{ ocrStatus.rapid_available ? '是' : '否（先执行 npm run build:ocr）' }}；
        完整包是否就绪：{{ ocrStatus.paddle_available ? '是' : '否' }}<br />
        当前运行：<strong>{{ formatActiveOcrLabel(ocrStatus.active_label) }}</strong>
      </p>
      <p v-if="ocrMessage" class="ocr-dev-msg">{{ ocrMessage }}</p>
    </div>

    <h3>开源仓库</h3>
    <p>
      <strong>网页版：</strong>
      <a href="https://github.com/xgan1/bidkingcalc-vue" target="_blank" rel="noopener noreferrer"
        >github.com/xgan1/bidkingcalc-vue</a>
    </p>
    <p>
      <strong>桌面版：</strong>
      <a href="https://github.com/xgan1/bidkingcalc-desktop" target="_blank" rel="noopener noreferrer"
        >github.com/xgan1/bidkingcalc-desktop</a>
      — 源码与 Windows 安装包见
      <a href="https://github.com/xgan1/bidkingcalc-desktop/releases" target="_blank" rel="noopener noreferrer"
        >Releases</a
      >（当前 v1.0.0）。
    </p>

    <h3>助手界面与分辨率</h3>
    <p>
      右侧助手主要在 <strong>4K、250% 缩放</strong> 下调校。其它分辨率一般可用；若字号或布局别扭，请到 Windows「设置 → 显示」调整缩放。
    </p>
    <ul>
      <li><strong>4K（3840×2160）</strong>：推荐 <strong>250%</strong></li>
      <li><strong>2K（2560×1440）</strong>：推荐 <strong>175%</strong></li>
      <li><strong>1080p（1920×1080）</strong>：推荐 <strong>125%</strong></li>
    </ul>

    <hr class="about-divider" />

    <h3>金色和橙色统一叫橙色</h3>
    <p>游戏里有时写「金色」、有时写「橙色」，计算器里统一按<strong>橙色</strong>处理。</p>

    <h3>艾哈迈德（石油王）</h3>

    <div class="about-images">
      <figure>
        <img src="/images/ahmed-tools.png" alt="艾哈迈德（石油王）道具列表截图" loading="lazy" />
        <figcaption>
          必带道具：<strong>普品均格、良品存量、普品扫描</strong>。计算器「石油王」页按回合对应：
          <strong>白绿平均格数 → 蓝色总数量 → 白绿总占位</strong>（局内可先买任意一件）。
        </figcaption>
      </figure>
    </div>

    <p>
      技能三回合固定给出：<strong>总藏品数量 → 橙色平均格数 → 紫色平均格数</strong>。
      三件道具对应填写：<strong>普品均格 → 良品存量 → 普品扫描</strong>。已填的项会参与推算，不必按顺序买齐。
    </p>

    <ol class="about-round-list">
      <li><strong>第一回合：</strong>技能给<strong>总藏品数量</strong> → 道具<strong>普品均格</strong>填<strong>白绿平均格数</strong>。</li>
      <li><strong>第二回合：</strong>技能给<strong>橙色平均格数</strong> → 道具<strong>良品存量</strong>填<strong>蓝色总数量</strong>。</li>
      <li><strong>第三回合：</strong>技能给<strong>紫色平均格数</strong> → 道具<strong>普品扫描</strong>填<strong>白绿总占位</strong>。</li>
    </ol>

    <p>
      局内若还有其它可读信息，可填表单里标<strong>「（可选）」</strong>的项。第四回合格数信息齐全时，可进一步推断红、橙总格数。
    </p>

    <h3>维克托（老头）</h3>

    <div class="about-images">
      <figure>
        <img src="/images/victor-tools.png" alt="维克托（老头）道具列表截图" loading="lazy" />
        <figcaption>老头道具示例；<strong>优品均格</strong>为常用必带。</figcaption>
      </figure>
    </div>

    <p>
      技能会提前给出红、橙、紫各自的<strong>总件数</strong>。用<strong>优品均格</strong>读出平均格数后，在「老头」页填<strong>平均格数（两位小数）</strong>，
      可列出紫色件数候选（如 7、14、21…），再对照技能给出的三档总件数排除。例如合计 11 件、候选下一档已是 14，则可定紫色 7 件，红橙合计 4 件。
    </p>
    <p>
      局面简单时，约<strong>两千五游戏币</strong>的<strong>优品均格</strong>往往够用；红橙合计超过约 40 件等复杂局面，可考虑<strong>珍品存量</strong>（约十万游戏币）直接看红色件数。
    </p>
    <p>
      <strong>老头</strong>线便宜、适合粗估红橙总数；<strong>石油王</strong>三回合道具合计约<strong>六千五游戏币</strong>，适合收窄红色区间。按本局选用。
    </p>
    <p class="about-disclaimer">
      结果为局内信息的<strong>数学推断与粗算</strong>，不是精确成交价；请结合区服与局面自行调整。
    </p>
  </section>
</template>

<style scoped>
.about-note {
  margin-top: 0.5em;
  padding: 10px 12px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.04);
  font-size: 0.92em;
  line-height: 1.55;
}

.about-table-wrap {
  overflow-x: auto;
  margin: 0.75em 0;
}

.about-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.95em;
}

.about-table th,
.about-table td {
  border: 1px solid var(--panel-border);
  padding: 8px 10px;
  text-align: left;
  vertical-align: top;
}

.about-table th {
  background: var(--panel-bg, rgba(0, 0, 0, 0.04));
  font-weight: 700;
}

.about-divider {
  margin: 1.25em 0;
  border: 0;
  border-top: 1px solid var(--panel-border);
}

.about-disclaimer {
  margin-top: 1em;
  padding-top: 0.5em;
  border-top: 1px dashed var(--panel-border);
  font-size: 0.92em;
  color: var(--text-sub);
}

.ocr-dev-panel {
  margin: 1em 0;
  padding: 12px 14px;
  border: 1px dashed #3b6fd9;
  border-radius: 8px;
  background: rgba(59, 111, 217, 0.06);
}

.ocr-dev-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 0.35em;
}

.ocr-dev-head h3 {
  margin: 0;
}

.ocr-dev-badge {
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 0.78em;
  font-weight: 700;
  color: #fff;
  background: #3b6fd9;
}

.ocr-dev-hints {
  margin: 0.5em 0 0.75em;
  padding-left: 1.25em;
  font-size: 0.92em;
  line-height: 1.55;
}

.ocr-dev-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0.75em 0;
}

.ocr-dev-btn {
  padding: 6px 12px;
  border: 1px solid var(--panel-border);
  border-radius: 6px;
  background: var(--panel-bg, #fff);
  cursor: pointer;
  font-size: 0.92em;
}

.ocr-dev-btn.active {
  border-color: #3b6fd9;
  background: rgba(59, 111, 217, 0.12);
  font-weight: 700;
}

.ocr-dev-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.ocr-dev-meta,
.ocr-dev-msg {
  font-size: 0.9em;
  color: var(--text-sub);
  line-height: 1.55;
}

.ocr-dev-panel kbd {
  padding: 1px 5px;
  border: 1px solid var(--panel-border);
  border-radius: 4px;
  font-size: 0.85em;
  background: rgba(0, 0, 0, 0.04);
}
</style>
