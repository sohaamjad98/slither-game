| Latency (ms) | Snapshots/s | RTT p50 (ms) | RTT p95 (ms) | Input→ack p50 (ms) | Down (kbit/s) |
| --: | --: | --: | --: | --: | --: |
| 0 | 19.1 | 3.8 | 5.3 | 38.2 | 236 |
| 25 | 19.6 | 52.1 | 53.4 | 69.6 | 249 |
| 50 | 19.3 | 102.3 | 104.5 | 121.9 | 258 |
| 100 | 19.5 | 202.1 | 205.8 | 241.2 | 238 |
| 150 | 19.7 | 302.3 | 304.7 | 339.1 | 271 |
| 200 | 19.6 | 402.3 | 405.9 | 440.9 | 241 |

*Table 7. Latency sweep: ten players, one-way latency added in each direction. No packets were lost.*

| Loss % | Snapshots/s | Snapshot loss % | Input loss % | RTT p50 (ms) | RTT p95 (ms) | Input→ack p50 (ms) | Down (kbit/s) |
| --: | --: | --: | --: | --: | --: | --: | --: |
| 0.0 | 19.1 | 0.0 | 0.0 | 3.1 | 4.8 | 37.9 | 223 |
| 1.0 | 18.9 | 1.0 | 0.9 | 3.4 | 6.2 | 37.8 | 203 |
| 5.0 | 18.5 | 5.2 | 5.0 | 2.9 | 202.1 | 36.4 | 215 |
| 10.0 | 17.5 | 10.8 | 9.9 | 3.1 | 202.9 | 37.0 | 203 |
| 20.0 | 15.8 | 19.6 | 19.9 | 3.5 | 400.8 | 35.5 | 213 |
| 30.0 | 13.9 | 29.6 | 29.8 | 152.6 | 401.9 | 35.7 | 195 |

*Table 8. Loss sweep: ten players, UDP loss in each direction (a lost TCP chunk waits 200 ms).*

| Jitter (± ms) | Stale % | Gap p95 (ms) | Snapshots/s | Input loss % | RTT p50 (ms) | RTT p95 (ms) | Input→ack p50 (ms) |
| --: | --: | --: | --: | --: | --: | --: | --: |
| 0 | 0.0 | 69 | 19.8 | 0.0 | 201.7 | 204.0 | 236.5 |
| 10 | 0.0 | 78 | 20.0 | 0.0 | 201.3 | 215.7 | 215.6 |
| 25 | 2.8 | 94 | 19.5 | 5.3 | 202.4 | 235.2 | 216.5 |
| 50 | 13.3 | 117 | 17.4 | 20.0 | 200.5 | 267.3 | 199.1 |
| 100 | 34.0 | 169 | 13.2 | 31.8 | 204.6 | 338.1 | 143.6 |

*Table 9. Jitter sweep: ten players, 100 ms one-way latency plus jitter. Stale = arrived after a newer snapshot and was discarded; input loss counts reordered inputs the server discarded.*

| Players | Snapshots/s | Down (kbit/s) | Mean snapshot (B) | Largest snapshot (B) | Ticks/s | Tick p50 (ms) | Tick p99 (ms) | Tick max (ms) |
| --: | --: | --: | --: | --: | --: | --: | --: | --: |
| 1 | 19.7 | 152 | 966 | 1,281 | 29.5 | 0.16 | 0.28 | 0.32 |
| 5 | 19.7 | 167 | 1,057 | 1,556 | 29.5 | 0.39 | 0.54 | 0.73 |
| 10 | 19.7 | 233 | 1,481 | 2,383 | 29.5 | 0.85 | 1.28 | 1.67 |
| 20 | 19.7 | 342 | 2,167 | 4,452 | 29.6 | 1.96 | 2.72 | 3.04 |
| 32 | 19.7 | 428 | 2,723 | 6,457 | 29.6 | 3.15 | 5.48 | 6.54 |

*Table 10. Scale sweep: clean network, 1 to 32 players (the server's maximum). Upstream was 4.9 kbit/s per player at every size.*
