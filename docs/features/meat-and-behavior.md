# 肉与属性行为

2026-12-09 完成。`public/data/game.json` 配置肉的资料量、进食速度、感知距离、策略权重和自由种策略持续时间。`World` 管理肉和进食结算，`behavior.ts` 选择移动目标。

| 规则 | 验收 |
| --- | --- |
| R1. 点「投放肉」会在场内随机投放，并把之后的空地点按切换为定点投肉。手动投放的肉从空中落下，落地后可进食。点「投放数码蛋」同样立即随机投蛋，并把空地点按切换回投蛋。投肉不消耗能量或养成名额，成功投放后冷却 1 秒。 | A1. 在浏览器检查按钮立即投放、空地沿用上次按钮类型。自动测试覆盖落地时机、冷却、刷新恢复和独立投蛋。 |
| R2. 每块肉含 1000 资料。成长期及以后每秒可吃 1000 资料，幼年期Ⅰ和Ⅱ按 `food.juvenileIntakePercent` 配置的比例进食，默认每秒 500。每一步以整数结算。肉吃完消失，进化和拖拽中的个体暂停进食。 | A2. 自动测试覆盖半秒后存档、多只个体争食，以及两个幼年阶段各自的进食速度。 |
| R3. 数据种优先避开战斗 DP 不低于自己的对手并觅食，病毒种偏向低阶段对手，疫苗种偏向同阶段对手，自由和可变种定期从三种策略中抽取一种。幼年期会靠近感知范围内的已落地肉块。 | A3. 自动测试确认各策略的移动方向和自由、可变种的策略存档恢复。 |
| R4. 手动回收场上个体时，每满 1000 数码资料抛出一块肉，每只个体最多抛出 `food.recycleScatter.maxPieces` 块，默认 66 块。肉从个体位置向外飞散，落地后可进食。回收返还能量的规则继续适用，肉块不会触发手动投肉冷却。 | A4. 自动测试覆盖 999 点、8999 点、上限边界、重复回收和刷新后继续落地。浏览器回收 8999 点个体后，确认八块肉向外散开。 |

未吃完的肉、肉块落地时间及自由种当前策略随存档恢复。2026-12-11 的幼年期进食改动通过 `npm test` 的 42 项测试。此前已在浏览器验证投放按钮、肉块渲染和窄屏布局。

## 图像生成提示词

使用内置图像生成工具，按参考图制作透明带骨烤肉，按游戏尺寸整理成 `public/items/meat.png`。

> Create one ORIGINAL retro 16-bit virtual-pet game inventory sprite, isolated transparent RGBA PNG: a compact cooked dark chestnut/caramel-brown bone-in roast with a single pale ivory/light gray bone running diagonally from lower left to upper right, both stub ends peeking out. Three-quarter view, like a tiny portable pet game collectible. Squat blocky rounded roast, crisp dark brown-black one-pixel-style contour, ochre pixel clusters on the upper-left, copper shadow pixels at bottom-right, limited about 12 deliberate solid colors. Coarse hard-edged hand-placed pixel clusters, intended to read in a tiny 32x32 game tile (render those few source pixels enlarged, with no smooth antialiasing). Central single object with generous even transparent margin. No outline glow, cast shadow, checkerboard, background, white backdrop, typography, or symbols.
