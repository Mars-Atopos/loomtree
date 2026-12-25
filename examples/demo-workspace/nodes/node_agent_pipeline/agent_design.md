# 异常归因 Agent 方案草案

## 输入上下文
- 来自 `reconcile_revenue.sql` 产出的 Top 50 异常单明细。
- 全局知识板中固化的表结构与已知避坑清单。

## 归因标签枚举
1. `FX_DATE_SHIFT`：汇率取值日偏移
2. `GIFT_ZERO_PRICE`：0 元赠品未对齐
3. `PARTIAL_REFUND_SEQ`：部分退款多次冲红
4. `UNSETTLED_IN_TRANSIT`：已发货未达结算日
