# HEEDA Coupang Dashboard

## 쿠팡 매출 동기화 규칙

1. HEEDA 제품은 100% RG(로켓그로스) 풀필먼트.
   매출 동기화는 **RG Order API만** 사용.
   Seller Order API, Revenue History API는 중복을 만드므로 **사용 금지**.

2. 동기화 후 반드시 **쿠팡 BI 매출과 대조 검증**.
   1% 이상 차이나면 성공 보고하지 말고 원인 조사부터.

3. 사용자가 쿠팡 BI 수치를 제시하면 그것이 **정답(ground truth)**.
   내 데이터와 다를 때 "새로고침하세요"가 아니라
   **내 데이터가 틀렸을 가능성을 먼저 검증**.
