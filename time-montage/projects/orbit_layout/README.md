# Forma 轨道布局验证

已使用 `forma-3d@0.4.5` 实际执行：

```bash
npx -y forma-3d@0.4.5 eval --strict --scene --out orbit.glb --render orbit.png orbit.forma
```

结果：`parts=2`，24 个卡位与一个人物体积参考圆柱，GLB 与四视图均成功导出。

边界：Forma 是 B-rep/CAD 实体建模工具，不是人物抠像或视频合成器。`orbit.glb` 只用于确认环形空间布局，不包含真实照片、人物贴图、运动轨迹或 alpha。最终视频由 `pages/app.js` 的投影与深度排序生成；人物透明素材由 `build/chroma_key.py` 生成。
