#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
天猫投放数据分析脚本 v2
用作后端计算逻辑原型与离线看板工具

功能：
1. 使用 pandas + openpyxl 读取Excel数据源
2. 根据字段映射清洗数据，按主体ID分组
3. 逐日计算全部派生指标
4. 计算逐日环比，首日环比置空
5. 逐指标检测异常（|环比|>25%）
6. 汇总整体KPI、异常统计、TOP异常主体
7. 将全部数据序列化为 PAYLOAD JSON
8. 注入HTML模板，生成独立自包含HTML看板文件，支持本地导出预览
"""

import argparse
import json
import os
import sys
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Any

import pandas as pd
import numpy as np


DEFAULT_FIELD_MAPPING = {
    "date": ["日期", "date", "统计日期", "时间"],
    "subject_id": ["主体ID", "计划ID", "单元ID", "创意ID", "商品ID", "店铺ID", "id"],
    "subject_name": ["主体名称", "计划名称", "单元名称", "创意名称", "商品名称", "名称", "name"],
    "spend": ["花费", "消耗", "推广花费", "成交花费", "spend", "cost"],
    "impressions": ["展现量", "曝光量", "展示数", "impressions", "pv"],
    "clicks": ["点击量", "点击数", "clicks", "click"],
    "orders": ["成交订单数", "订单数", "成交笔数", "支付订单数", "orders"],
    "gmv": ["成交金额", "支付金额", "成交额", "gmv", "pay_amt", "amount"],
    "conversions": ["转化数", "成交转化数", "conversions"],
}


HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>投放数据看板</title>
<script src="https://cdn.jsdelivr.net/npm/echarts@5.4.3/dist/echarts.min.js"></script>
<style>
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f0f2f5; padding: 16px; }
.header { background: linear-gradient(135deg, #1677ff 0%, #722ed1 100%); color: white; padding: 24px; border-radius: 12px; margin-bottom: 16px; }
.header h1 { font-size: 24px; margin-bottom: 8px; }
.header .meta { display: flex; gap: 24px; flex-wrap: wrap; opacity: 0.9; font-size: 14px; }
.alert { padding: 12px 16px; border-radius: 8px; margin-bottom: 16px; display: flex; align-items: center; gap: 8px; }
.alert.blue { background: #e6f4ff; color: #1677ff; border: 1px solid #91caff; }
.alert.orange { background: #fff7e6; color: #d46b08; border: 1px solid #ffd591; }
.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-bottom: 16px; }
.kpi-card { background: white; padding: 20px; border-radius: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.06); }
.kpi-card .label { font-size: 14px; color: #666; margin-bottom: 8px; }
.kpi-card .value { font-size: 28px; font-weight: 600; color: #1a1a1a; }
.kpi-card .change { font-size: 13px; margin-top: 6px; }
.change.up { color: #f5222d; }
.change.down { color: #52c41a; }
.chart-grid { display: grid; grid-template-columns: 2fr 1fr; gap: 16px; margin-bottom: 16px; }
.chart-card { background: white; padding: 20px; border-radius: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.06); }
.chart-card h3 { font-size: 16px; margin-bottom: 12px; color: #1a1a1a; }
.chart { width: 100%; height: 320px; }
.section { background: white; padding: 20px; border-radius: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.06); margin-bottom: 16px; }
.section h3 { font-size: 16px; margin-bottom: 16px; color: #1a1a1a; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid #f0f0f0; }
th { background: #fafafa; font-weight: 500; color: #666; }
tr:hover { background: #f9f9f9; }
.anomaly-badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 500; }
.anomaly-badge.up { background: #fff1f0; color: #cf1322; }
.anomaly-badge.down { background: #f6ffed; color: #389e0d; }
.footer { text-align: center; color: #999; font-size: 12px; padding: 16px; }
@media (max-width: 900px) { .chart-grid { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="header">
  <h1>📊 投放数据看板</h1>
  <div class="meta">
    <span>数据区间：__DATE_RANGE__</span>
    <span>主体数量：__SUBJECT_COUNT__</span>
    <span>数据条数：__RECORD_COUNT__</span>
    <span>生成时间：__GEN_TIME__</span>
  </div>
</div>

<div class="alert blue">
  <span>📈</span>
  <span>当前启用环比模式，覆盖 __DATE_RANGE__ 数据范围</span>
</div>

__WARNING_BLOCK__

<div class="kpi-grid">
__KPI_CARDS__
</div>

<div class="chart-grid">
  <div class="chart-card">
    <h3>花费趋势</h3>
    <div id="trendChart" class="chart"></div>
  </div>
  <div class="chart-card">
    <h3>TOP 5 主体花费占比</h3>
    <div id="pieChart" class="chart"></div>
  </div>
</div>

<div class="chart-grid">
  <div class="chart-card">
    <h3>各主体花费对比</h3>
    <div id="barChart" class="chart"></div>
  </div>
  <div class="chart-card">
    <h3>ROI 趋势</h3>
    <div id="roiChart" class="chart"></div>
  </div>
</div>

<div class="section">
  <h3>⚠️ 异常检测统计</h3>
  <div class="kpi-grid">
    <div class="kpi-card">
      <div class="label">异常指标总数</div>
      <div class="value" style="color:#cf1322">__ANOMALY_TOTAL__</div>
    </div>
    <div class="kpi-card">
      <div class="label">异常主体数</div>
      <div class="value" style="color:#d46b08">__ANOMALY_SUBJECTS__</div>
    </div>
    <div class="kpi-card">
      <div class="label">异常天数</div>
      <div class="value" style="color:#d48806">__ANOMALY_DAYS__</div>
    </div>
    <div class="kpi-card">
      <div class="label">异常阈值</div>
      <div class="value" style="font-size:20px">±__ANOMALY_THRESHOLD__%</div>
    </div>
  </div>
</div>

<div class="section">
  <h3>🔝 TOP 异常主体</h3>
  <table>
    <thead>
      <tr><th>排名</th><th>主体名称</th><th>异常次数</th><th>主要异常指标</th><th>最大波动</th></tr>
    </thead>
    <tbody>
__ANOMALY_TABLE__
    </tbody>
  </table>
</div>

<div class="section">
  <h3>📋 每日明细数据</h3>
  <table>
    <thead>
      <tr><th>日期</th><th>花费</th><th>展现</th><th>点击</th><th>CTR</th><th>CPC</th><th>成交</th><th>GMV</th><th>ROI</th></tr>
    </thead>
    <tbody>
__DAILY_TABLE__
    </tbody>
  </table>
</div>

<div class="footer">
  由 analyze_tmall_spend_v2.py 生成 | 数据来源：__DATA_SOURCE__
</div>

<script>
const PAYLOAD = __PAYLOAD_JSON__;

// 花费趋势图
const trendChart = echarts.init(document.getElementById('trendChart'));
trendChart.setOption({
  tooltip: { trigger: 'axis' },
  legend: { data: ['花费', 'GMV'], top: 0 },
  grid: { left: 50, right: 20, top: 40, bottom: 30 },
  xAxis: { type: 'category', data: PAYLOAD.trend.dates },
  yAxis: [
    { type: 'value', name: '花费(元)' },
    { type: 'value', name: 'GMV(元)' }
  ],
  series: [
    { name: '花费', type: 'line', smooth: true, data: PAYLOAD.trend.spend, itemStyle: { color: '#1677ff' }, areaStyle: { opacity: 0.1 } },
    { name: 'GMV', type: 'line', smooth: true, yAxisIndex: 1, data: PAYLOAD.trend.gmv, itemStyle: { color: '#722ed1' }, areaStyle: { opacity: 0.1 } }
  ]
});

// TOP5饼图
const pieChart = echarts.init(document.getElementById('pieChart'));
pieChart.setOption({
  tooltip: { trigger: 'item', formatter: '{b}: ¥{c} ({d}%)' },
  series: [{
    type: 'pie',
    radius: ['40%', '70%'],
    center: ['50%', '55%'],
    data: PAYLOAD.top5_spend,
    label: { formatter: '{b}\\n{d}%', fontSize: 11 }
  }]
});

// 柱状图
const barChart = echarts.init(document.getElementById('barChart'));
barChart.setOption({
  tooltip: { trigger: 'axis' },
  grid: { left: 120, right: 20, top: 20, bottom: 30 },
  xAxis: { type: 'value', name: '花费(元)' },
  yAxis: { type: 'category', data: PAYLOAD.bar_subjects.names, inverse: true },
  series: [{
    type: 'bar',
    data: PAYLOAD.bar_subjects.spend,
    itemStyle: { color: new echarts.graphic.LinearGradient(0, 0, 1, 0, [
      { offset: 0, color: '#91caff' },
      { offset: 1, color: '#1677ff' }
    ])},
    label: { show: true, position: 'right', formatter: '¥{c}' }
  }]
});

// ROI趋势
const roiChart = echarts.init(document.getElementById('roiChart'));
roiChart.setOption({
  tooltip: { trigger: 'axis', formatter: '{b}<br/>ROI: {c}' },
  grid: { left: 50, right: 20, top: 20, bottom: 30 },
  xAxis: { type: 'category', data: PAYLOAD.trend.dates },
  yAxis: { type: 'value', name: 'ROI' },
  series: [{
    type: 'line',
    smooth: true,
    data: PAYLOAD.trend.roi,
    itemStyle: { color: '#52c41a' },
    areaStyle: { opacity: 0.1, color: '#52c41a' },
    markLine: { data: [{ yAxis: 1, lineStyle: { color: '#f5222d', type: 'dashed' }, label: { formatter: 'ROI=1' } }] }
  }]
});

window.addEventListener('resize', () => {
  trendChart.resize();
  pieChart.resize();
  barChart.resize();
  roiChart.resize();
});
</script>
</body>
</html>
"""


class TmallSpendAnalyzer:
    """天猫投放数据分析器"""

    def __init__(
        self,
        excel_path: str,
        sheet_name: Optional[str] = None,
        field_mapping: Optional[Dict[str, List[str]]] = None,
        anomaly_threshold: float = 0.25,
    ):
        self.excel_path = excel_path
        self.sheet_name = sheet_name
        self.field_mapping = field_mapping or DEFAULT_FIELD_MAPPING
        self.anomaly_threshold = anomaly_threshold

        self.raw_df: Optional[pd.DataFrame] = None
        self.clean_df: Optional[pd.DataFrame] = None
        self.daily_df: Optional[pd.DataFrame] = None
        self.subject_daily_df: Optional[pd.DataFrame] = None
        self.anomalies: List[Dict[str, Any]] = []

    def load_excel(self) -> pd.DataFrame:
        """读取Excel文件"""
        if not os.path.exists(self.excel_path):
            raise FileNotFoundError(f"文件不存在: {self.excel_path}")

        print(f"📖 读取Excel文件: {self.excel_path}")
        df = pd.read_excel(self.excel_path, sheet_name=self.sheet_name or 0, engine="openpyxl")
        self.raw_df = df
        print(f"   原始数据: {df.shape[0]} 行, {df.shape[1]} 列")
        return df

    def _detect_date_column(self, df: pd.DataFrame) -> Optional[str]:
        """自动检测日期列"""
        candidates = self.field_mapping.get("date", ["日期"])
        for col in df.columns:
            col_str = str(col).strip()
            for candidate in candidates:
                if candidate.lower() in col_str.lower():
                    return col
        return None

    def _detect_column(self, df: pd.DataFrame, field_key: str) -> Optional[str]:
        """根据字段映射检测列名"""
        candidates = self.field_mapping.get(field_key, [])
        for col in df.columns:
            col_str = str(col).strip()
            for candidate in candidates:
                if candidate.lower() == col_str.lower() or candidate.lower() in col_str.lower():
                    return col
        return None

    def _is_summary_row(self, row: pd.Series) -> bool:
        """判断是否为合计/汇总行"""
        first_val = str(row.iloc[0]) if len(row) > 0 else ""
        summary_keywords = ["合计", "总计", "汇总", "小计", "平均", "平均值", "total", "sum", "avg"]
        return any(kw in first_val.lower() for kw in summary_keywords)

    def _parse_date_smart(self, date_str: str) -> Optional[pd.Timestamp]:
        """智能解析多种日期格式"""
        if pd.isna(date_str):
            return None

        date_str = str(date_str).strip()
        if not date_str:
            return None

        formats = [
            "%Y-%m-%d",
            "%Y/%m/%d",
            "%Y年%m月%d日",
            "%m/%d/%Y",
            "%d/%m/%Y",
            "%Y%m%d",
            "%Y-%m-%d %H:%M:%S",
            "%Y/%m/%d %H:%M:%S",
        ]

        for fmt in formats:
            try:
                return pd.Timestamp(datetime.strptime(date_str, fmt))
            except (ValueError, TypeError):
                continue

        try:
            return pd.to_datetime(date_str)
        except (ValueError, TypeError):
            return None

    def clean_data(self) -> pd.DataFrame:
        """清洗数据"""
        if self.raw_df is None:
            self.load_excel()

        df = self.raw_df.copy()
        print(f"🧹 开始数据清洗...")

        date_col = self._detect_date_column(df)
        if not date_col:
            raise ValueError("未找到日期列，请检查字段映射配置")
        print(f"   日期列: {date_col}")

        df = df[~df.apply(self._is_summary_row, axis=1)]
        print(f"   移除汇总行后: {df.shape[0]} 行")

        df["_date_parsed"] = df[date_col].apply(self._parse_date_smart)
        df = df.dropna(subset=["_date_parsed"])
        print(f"   有效日期行: {df.shape[0]} 行")

        column_map = {}
        for field_key in self.field_mapping.keys():
            if field_key == "date":
                continue
            col = self._detect_column(df, field_key)
            if col:
                column_map[col] = field_key
                print(f"   {field_key}: {col}")

        df = df.rename(columns=column_map)
        df["date"] = df["_date_parsed"].dt.date
        df = df.drop(columns=["_date_parsed"])

        numeric_fields = [
            f for f in ["spend", "impressions", "clicks", "orders", "gmv", "conversions"]
            if f in df.columns
        ]
        for field in numeric_fields:
            df[field] = pd.to_numeric(df[field], errors="coerce").fillna(0)

        if "subject_id" not in df.columns:
            if "subject_name" in df.columns:
                df["subject_id"] = df["subject_name"]
            else:
                df["subject_id"] = "all"

        if "subject_name" not in df.columns:
            df["subject_name"] = df["subject_id"]

        self.clean_df = df
        print(f"✅ 清洗完成: {df.shape[0]} 条有效记录")
        return df

    def compute_daily_metrics(self) -> pd.DataFrame:
        """逐日计算全部派生指标"""
        if self.clean_df is None:
            self.clean_data()

        df = self.clean_df.copy()

        daily = df.groupby("date").agg(
            spend=("spend", "sum"),
            impressions=("impressions", "sum"),
            clicks=("clicks", "sum"),
            orders=("orders", "sum"),
            gmv=("gmv", "sum"),
            conversions=("conversions", "sum"),
            subject_count=("subject_id", "nunique"),
        ).reset_index()

        daily["ctr"] = np.where(daily["impressions"] > 0, daily["clicks"] / daily["impressions"], 0)
        daily["cpc"] = np.where(daily["clicks"] > 0, daily["spend"] / daily["clicks"], 0)
        daily["cvr"] = np.where(daily["clicks"] > 0, daily["orders"] / daily["clicks"], 0)
        daily["roi"] = np.where(daily["spend"] > 0, daily["gmv"] / daily["spend"], 0)
        daily["cpa"] = np.where(daily["conversions"] > 0, daily["spend"] / daily["conversions"], 0)

        daily = daily.sort_values("date").reset_index(drop=True)
        self.daily_df = daily
        print(f"📊 计算完成: {len(daily)} 天数据")
        return daily

    def compute_subject_daily(self) -> pd.DataFrame:
        """按主体+日期计算指标"""
        if self.clean_df is None:
            self.clean_data()

        df = self.clean_df.copy()

        subject_daily = df.groupby(["subject_id", "subject_name", "date"]).agg(
            spend=("spend", "sum"),
            impressions=("impressions", "sum"),
            clicks=("clicks", "sum"),
            orders=("orders", "sum"),
            gmv=("gmv", "sum"),
            conversions=("conversions", "sum"),
        ).reset_index()

        subject_daily["ctr"] = np.where(subject_daily["impressions"] > 0, subject_daily["clicks"] / subject_daily["impressions"], 0)
        subject_daily["cpc"] = np.where(subject_daily["clicks"] > 0, subject_daily["spend"] / subject_daily["clicks"], 0)
        subject_daily["roi"] = np.where(subject_daily["spend"] > 0, subject_daily["gmv"] / subject_daily["spend"], 0)
        subject_daily = subject_daily.sort_values(["subject_id", "date"]).reset_index(drop=True)

        self.subject_daily_df = subject_daily
        return subject_daily

    def compute_mom(self, df: pd.DataFrame, metric_cols: List[str]) -> pd.DataFrame:
        """计算逐日环比"""
        result = df.copy()
        for col in metric_cols:
            if col in result.columns:
                result[f"{col}_mom"] = result[col].pct_change()
                result.loc[result.index[0], f"{col}_mom"] = np.nan
        return result

    def detect_anomalies(self) -> List[Dict[str, Any]]:
        """逐指标检测异常（|环比|>阈值）"""
        if self.daily_df is None:
            self.compute_daily_metrics()

        if self.subject_daily_df is None:
            self.compute_subject_daily()

        self.anomalies = []
        metric_cols = ["spend", "impressions", "clicks", "orders", "gmv", "roi", "ctr"]

        daily_with_mom = self.compute_mom(self.daily_df, metric_cols)
        for _, row in daily_with_mom.iterrows():
            date_str = str(row["date"])
            for col in metric_cols:
                mom_col = f"{col}_mom"
                if mom_col in row and pd.notna(row[mom_col]):
                    if abs(row[mom_col]) > self.anomaly_threshold:
                        self.anomalies.append({
                            "date": date_str,
                            "subject_id": "all",
                            "subject_name": "整体",
                            "metric": col,
                            "value": float(row[col]),
                            "mom": float(row[mom_col]),
                            "type": "up" if row[mom_col] > 0 else "down",
                            "level": "high" if abs(row[mom_col]) > 0.5 else "medium",
                        })

        subject_mom_list = []
        for subj_id, subj_df in self.subject_daily_df.groupby("subject_id"):
            subj_df = subj_df.sort_values("date").reset_index(drop=True)
            subj_mom = self.compute_mom(subj_df, metric_cols)
            subject_mom_list.append(subj_mom)

        if subject_mom_list:
            all_subject_mom = pd.concat(subject_mom_list, ignore_index=True)
            for _, row in all_subject_mom.iterrows():
                date_str = str(row["date"])
                for col in metric_cols:
                    mom_col = f"{col}_mom"
                    if mom_col in row and pd.notna(row[mom_col]):
                        if abs(row[mom_col]) > self.anomaly_threshold:
                            self.anomalies.append({
                                "date": date_str,
                                "subject_id": str(row["subject_id"]),
                                "subject_name": str(row["subject_name"]),
                                "metric": col,
                                "value": float(row[col]),
                                "mom": float(row[mom_col]),
                                "type": "up" if row[mom_col] > 0 else "down",
                                "level": "high" if abs(row[mom_col]) > 0.5 else "medium",
                            })

        print(f"⚠️  检测到 {len(self.anomalies)} 个异常指标")
        return self.anomalies

    def summarize_kpi(self) -> Dict[str, Any]:
        """汇总整体KPI"""
        if self.daily_df is None:
            self.compute_daily_metrics()

        df = self.daily_df
        total = df.sum(numeric_only=True)

        total_spend = float(total.get("spend", 0))
        total_gmv = float(total.get("gmv", 0))
        total_impressions = float(total.get("impressions", 0))
        total_clicks = float(total.get("clicks", 0))
        total_orders = float(total.get("orders", 0))
        total_roi = total_gmv / total_spend if total_spend > 0 else 0
        total_ctr = total_clicks / total_impressions if total_impressions > 0 else 0
        total_cpc = total_spend / total_clicks if total_clicks > 0 else 0

        date_min = str(df["date"].min())
        date_max = str(df["date"].max())
        subject_count = int(total.get("subject_count", 0))

        if len(df) >= 2:
            first_half = df.iloc[: len(df) // 2]
            second_half = df.iloc[len(df) // 2 :]
            spend_mom = (second_half["spend"].sum() - first_half["spend"].sum()) / first_half["spend"].sum() if first_half["spend"].sum() > 0 else 0
            gmv_mom = (second_half["gmv"].sum() - first_half["gmv"].sum()) / first_half["gmv"].sum() if first_half["gmv"].sum() > 0 else 0
            roi_mom = (second_half["gmv"].sum() / second_half["spend"].sum() - first_half["gmv"].sum() / first_half["spend"].sum()) / (first_half["gmv"].sum() / first_half["spend"].sum()) if first_half["spend"].sum() > 0 and first_half["gmv"].sum() > 0 else 0
        else:
            spend_mom = gmv_mom = roi_mom = 0

        return {
            "total_spend": total_spend,
            "total_gmv": total_gmv,
            "total_impressions": total_impressions,
            "total_clicks": total_clicks,
            "total_orders": total_orders,
            "total_roi": total_roi,
            "total_ctr": total_ctr,
            "total_cpc": total_cpc,
            "date_min": date_min,
            "date_max": date_max,
            "day_count": len(df),
            "subject_count": subject_count,
            "record_count": len(self.clean_df) if self.clean_df is not None else 0,
            "spend_mom": spend_mom,
            "gmv_mom": gmv_mom,
            "roi_mom": roi_mom,
        }

    def get_top_anomaly_subjects(self, top_n: int = 10) -> List[Dict[str, Any]]:
        """TOP异常主体"""
        if not self.anomalies:
            self.detect_anomalies()

        subject_stats: Dict[str, Dict[str, Any]] = {}
        for a in self.anomalies:
            sid = a["subject_id"]
            if sid == "all":
                continue
            if sid not in subject_stats:
                subject_stats[sid] = {
                    "subject_id": sid,
                    "subject_name": a["subject_name"],
                    "anomaly_count": 0,
                    "max_mom": 0,
                    "metrics": {},
                }
            subject_stats[sid]["anomaly_count"] += 1
            metric = a["metric"]
            subject_stats[sid]["metrics"][metric] = subject_stats[sid]["metrics"].get(metric, 0) + 1
            if abs(a["mom"]) > abs(subject_stats[sid]["max_mom"]):
                subject_stats[sid]["max_mom"] = a["mom"]

        sorted_subjects = sorted(
            subject_stats.values(),
            key=lambda x: x["anomaly_count"],
            reverse=True,
        )[:top_n]

        for s in sorted_subjects:
            top_metrics = sorted(s["metrics"].items(), key=lambda x: x[1], reverse=True)[:3]
            s["top_metrics"] = [m[0] for m in top_metrics]
            del s["metrics"]

        return sorted_subjects

    def get_trend_data(self) -> Dict[str, List[Any]]:
        """获取趋势数据"""
        if self.daily_df is None:
            self.compute_daily_metrics()

        df = self.daily_df
        return {
            "dates": [str(d) for d in df["date"].tolist()],
            "spend": [float(v) for v in df["spend"].tolist()],
            "gmv": [float(v) for v in df["gmv"].tolist()],
            "clicks": [float(v) for v in df["clicks"].tolist()],
            "orders": [float(v) for v in df["orders"].tolist()],
            "impressions": [float(v) for v in df["impressions"].tolist()],
            "roi": [float(v) for v in df["roi"].tolist()],
            "ctr": [float(v) for v in df["ctr"].tolist()],
        }

    def get_subject_rank(self, top_n: int = 10) -> Dict[str, Any]:
        """获取主体排名"""
        if self.subject_daily_df is None:
            self.compute_subject_daily()

        subj_total = self.subject_daily_df.groupby(["subject_id", "subject_name"]).agg(
            spend=("spend", "sum"),
            gmv=("gmv", "sum"),
            clicks=("clicks", "sum"),
        ).reset_index()
        subj_total = subj_total.sort_values("spend", ascending=False).head(top_n)

        return {
            "names": subj_total["subject_name"].tolist(),
            "ids": subj_total["subject_id"].tolist(),
            "spend": [float(v) for v in subj_total["spend"].tolist()],
            "gmv": [float(v) for v in subj_total["gmv"].tolist()],
        }

    def get_warning_info(self) -> Dict[str, Any]:
        """获取预警信息：花费>0无成交"""
        if self.subject_daily_df is None:
            self.compute_subject_daily()

        df = self.subject_daily_df
        zero_order_rows = df[(df["spend"] > 0) & (df["orders"] == 0)]
        affected_subjects = zero_order_rows["subject_id"].nunique()

        return {
            "has_warning": len(zero_order_rows) > 0,
            "zero_order_count": len(zero_order_rows),
            "affected_subjects": affected_subjects,
            "total_spend_zero_order": float(zero_order_rows["spend"].sum()),
        }

    def build_payload(self) -> Dict[str, Any]:
        """构建完整PAYLOAD JSON"""
        print("📦 构建数据 Payload...")

        kpi = self.summarize_kpi()
        trend = self.get_trend_data()
        subject_rank = self.get_subject_rank(10)
        top5 = self.get_subject_rank(5)
        top_anomaly = self.get_top_anomaly_subjects(10)
        warning = self.get_warning_info()
        anomaly_days = len(set(a["date"] for a in self.anomalies))
        anomaly_subjects = len(set(a["subject_id"] for a in self.anomalies if a["subject_id"] != "all"))

        payload = {
            "kpi": kpi,
            "trend": trend,
            "subject_rank": subject_rank,
            "top5_spend": [
                {"name": name, "value": spend}
                for name, spend in zip(top5["names"], top5["spend"])
            ],
            "bar_subjects": subject_rank,
            "anomalies": self.anomalies,
            "anomaly_summary": {
                "total": len(self.anomalies),
                "subjects": anomaly_subjects,
                "days": anomaly_days,
                "threshold": self.anomaly_threshold * 100,
            },
            "top_anomaly_subjects": top_anomaly,
            "warning": warning,
            "daily_data": self.daily_df.to_dict("records") if self.daily_df is not None else [],
            "subject_daily_data": self.subject_daily_df.to_dict("records") if self.subject_daily_df is not None else [],
            "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "data_source": os.path.basename(self.excel_path),
        }

        return payload

    def _fmt_num(self, value: float, suffix: str = "", decimals: int = 2) -> str:
        """格式化数字"""
        if abs(value) >= 10000:
            return f"{value/10000:.{decimals}f}万{suffix}"
        return f"{value:.{decimals}f}{suffix}"

    def _fmt_pct(self, value: float, decimals: int = 2) -> str:
        """格式化百分比"""
        return f"{value * 100:.{decimals}f}%"

    def _fmt_mom(self, value: float) -> str:
        """格式化环比"""
        if pd.isna(value):
            return "-"
        icon = "↑" if value > 0 else "↓"
        color_class = "up" if value > 0 else "down"
        return f'<span class="change {color_class}">{icon} {abs(value)*100:.2f}%</span>'

    def generate_html(self, output_path: str) -> str:
        """生成独立自包含HTML看板文件"""
        payload = self.build_payload()
        kpi = payload["kpi"]
        warning = payload["warning"]
        anomaly_summary = payload["anomaly_summary"]
        top_anomaly = payload["top_anomaly_subjects"]

        warning_block = ""
        if warning["has_warning"]:
            warning_block = f'''
<div class="alert orange">
  <span>⚠️</span>
  <span>存在花费>0无成交的投放数据，涉及 {warning["affected_subjects"]} 个主体，{warning["zero_order_count"]} 条记录，无效花费 ¥{warning["total_spend_zero_order"]:.2f}</span>
</div>'''

        kpi_cards = f"""
<div class="kpi-card">
  <div class="label">总花费</div>
  <div class="value">¥{self._fmt_num(kpi['total_spend'])}</div>
  {self._fmt_mom(kpi['spend_mom'])}
</div>
<div class="kpi-card">
  <div class="label">总GMV</div>
  <div class="value">¥{self._fmt_num(kpi['total_gmv'])}</div>
  {self._fmt_mom(kpi['gmv_mom'])}
</div>
<div class="kpi-card">
  <div class="label">总ROI</div>
  <div class="value">{kpi['total_roi']:.2f}</div>
  {self._fmt_mom(kpi['roi_mom'])}
</div>
<div class="kpi-card">
  <div class="label">总点击</div>
  <div class="value">{self._fmt_num(kpi['total_clicks'], '')}</div>
</div>
<div class="kpi-card">
  <div class="label">总展现</div>
  <div class="value">{self._fmt_num(kpi['total_impressions'], '')}</div>
</div>
<div class="kpi-card">
  <div class="label">CTR</div>
  <div class="value">{self._fmt_pct(kpi['total_ctr'])}</div>
</div>
<div class="kpi-card">
  <div class="label">CPC</div>
  <div class="value">¥{kpi['total_cpc']:.2f}</div>
</div>
<div class="kpi-card">
  <div class="label">成交订单</div>
  <div class="value">{self._fmt_num(kpi['total_orders'], '')}</div>
</div>
"""

        anomaly_table = ""
        for i, s in enumerate(top_anomaly, 1):
            max_mom_str = f"{'↑' if s['max_mom'] > 0 else '↓'} {abs(s['max_mom'])*100:.1f}%"
            top_metrics_str = "、".join(s["top_metrics"])
            anomaly_table += f"""      <tr>
        <td>{i}</td>
        <td>{s['subject_name']}</td>
        <td><span class="anomaly-badge up">{s['anomaly_count']} 次</span></td>
        <td>{top_metrics_str}</td>
        <td>{max_mom_str}</td>
      </tr>\n"""

        if not top_anomaly:
            anomaly_table = '      <tr><td colspan="5" style="text-align:center;color:#999">暂无异常数据</td></tr>'

        daily_table = ""
        for row in payload["daily_data"]:
            daily_table += f"""      <tr>
        <td>{row['date']}</td>
        <td>¥{row['spend']:.2f}</td>
        <td>{row['impressions']:.0f}</td>
        <td>{row['clicks']:.0f}</td>
        <td>{row['ctr']*100:.2f}%</td>
        <td>¥{row['cpc']:.2f}</td>
        <td>{row['orders']:.0f}</td>
        <td>¥{row['gmv']:.2f}</td>
        <td>{row['roi']:.2f}</td>
      </tr>\n"""

        html = HTML_TEMPLATE
        html = html.replace("__DATE_RANGE__", f"{kpi['date_min']} ~ {kpi['date_max']}")
        html = html.replace("__SUBJECT_COUNT__", str(kpi["subject_count"]))
        html = html.replace("__RECORD_COUNT__", str(kpi["record_count"]))
        html = html.replace("__GEN_TIME__", payload["generated_at"])
        html = html.replace("__WARNING_BLOCK__", warning_block)
        html = html.replace("__KPI_CARDS__", kpi_cards)
        html = html.replace("__ANOMALY_TOTAL__", str(anomaly_summary["total"]))
        html = html.replace("__ANOMALY_SUBJECTS__", str(anomaly_summary["subjects"]))
        html = html.replace("__ANOMALY_DAYS__", str(anomaly_summary["days"]))
        html = html.replace("__ANOMALY_THRESHOLD__", str(int(anomaly_summary["threshold"])))
        html = html.replace("__ANOMALY_TABLE__", anomaly_table)
        html = html.replace("__DAILY_TABLE__", daily_table)
        html = html.replace("__DATA_SOURCE__", payload["data_source"])
        html = html.replace("__PAYLOAD_JSON__", json.dumps(payload, ensure_ascii=False, default=str))

        os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
        with open(output_path, "w", encoding="utf-8") as f:
            f.write(html)

        print(f"✅ HTML看板已生成: {output_path}")
        return output_path

    def export_json(self, output_path: str) -> str:
        """导出PAYLOAD JSON"""
        payload = self.build_payload()
        os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
        with open(output_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2, default=str)
        print(f"✅ JSON数据已导出: {output_path}")
        return output_path

    def export_csv(self, output_path: str) -> str:
        """导出清洗后数据为CSV"""
        if self.clean_df is None:
            self.clean_data()
        os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
        self.clean_df.to_csv(output_path, index=False, encoding="utf-8-sig")
        print(f"✅ CSV数据已导出: {output_path}")
        return output_path

    def run_full_analysis(self, output_dir: str = "./output") -> Dict[str, str]:
        """运行完整分析流程"""
        print("=" * 60)
        print("🚀 天猫投放数据分析 v2")
        print("=" * 60)

        self.load_excel()
        self.clean_data()
        self.compute_daily_metrics()
        self.compute_subject_daily()
        self.detect_anomalies()

        base_name = os.path.splitext(os.path.basename(self.excel_path))[0]
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

        html_path = os.path.join(output_dir, f"{base_name}_dashboard_{timestamp}.html")
        json_path = os.path.join(output_dir, f"{base_name}_payload_{timestamp}.json")
        csv_path = os.path.join(output_dir, f"{base_name}_clean_{timestamp}.csv")

        self.generate_html(html_path)
        self.export_json(json_path)
        self.export_csv(csv_path)

        print("\n" + "=" * 60)
        print("🎉 分析完成！")
        print(f"   HTML看板: {html_path}")
        print(f"   JSON数据: {json_path}")
        print(f"   CSV数据:  {csv_path}")
        print("=" * 60)

        return {
            "html": html_path,
            "json": json_path,
            "csv": csv_path,
        }


def main():
    parser = argparse.ArgumentParser(
        description="天猫投放数据分析脚本 v2 - 离线看板工具",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
示例:
  python analyze_tmall_spend_v2.py -i data/spend.xlsx
  python analyze_tmall_spend_v2.py -i data/spend.xlsx -o ./output
  python analyze_tmall_spend_v2.py -i data/spend.xlsx --threshold 0.3
  python analyze_tmall_spend_v2.py -i data/spend.xlsx --sheet "Sheet1"
        """,
    )
    parser.add_argument("-i", "--input", required=True, help="Excel文件路径")
    parser.add_argument("-o", "--output", default="./output", help="输出目录 (默认: ./output)")
    parser.add_argument("--sheet", default=None, help="指定工作表名称")
    parser.add_argument("--threshold", type=float, default=0.25, help="异常阈值 (默认: 0.25, 即25%)")
    parser.add_argument("--json-only", action="store_true", help="只导出JSON数据")
    parser.add_argument("--html-only", action="store_true", help="只生成HTML看板")

    args = parser.parse_args()

    analyzer = TmallSpendAnalyzer(
        excel_path=args.input,
        sheet_name=args.sheet,
        anomaly_threshold=args.threshold,
    )

    if args.json_only:
        analyzer.load_excel()
        analyzer.clean_data()
        analyzer.compute_daily_metrics()
        analyzer.compute_subject_daily()
        analyzer.detect_anomalies()
        base_name = os.path.splitext(os.path.basename(args.input))[0]
        analyzer.export_json(os.path.join(args.output, f"{base_name}_payload.json"))
    elif args.html_only:
        analyzer.load_excel()
        analyzer.clean_data()
        analyzer.compute_daily_metrics()
        analyzer.compute_subject_daily()
        analyzer.detect_anomalies()
        base_name = os.path.splitext(os.path.basename(args.input))[0]
        analyzer.generate_html(os.path.join(args.output, f"{base_name}_dashboard.html"))
    else:
        analyzer.run_full_analysis(args.output)


if __name__ == "__main__":
    main()
