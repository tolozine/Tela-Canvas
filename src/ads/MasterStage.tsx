import { ChevronRight, Home, Image, LoaderCircle, Lock, Package, Palette, Plus, ShieldCheck, Sparkles, Trash2, Upload, UserRound } from 'lucide-react';
import type { CanvasNode, ModelOption } from '../types';
import { ModelOptions } from '../agent/Preferences';
import { assetKind, Preview, ReferenceShelf } from './Assets';
import { activeNode, JobState, type StageData } from './ProductionStages';
import { ensureMasterFrames, type AdMasterFrame, type ImageReviewReport } from './types';

const META: Record<string, { icon: typeof UserRound; desc: string }> = {
  MASTER_CAST: { icon: UserRound, desc: '锁定演员五官、年龄、发型、服装与手持物，防止跨镜换脸/换装' },
  MASTER_PRODUCT: { icon: Package, desc: '锁定产品真实外形、比例、材质与硬件结构，防止跨镜变形' },
  MASTER_ROOM_TV: { icon: Home, desc: '锁定房间空间结构、家具机位与恒定基础环境光' },
  MASTER_STYLE: { icon: Palette, desc: '锁定全片影调、色彩科学、对比度与电影摄影质感' }
};

export function MasterStage({
  ad, nodes, busy, jobs, pick, preview, models, setModel,
  generateMasters, updateMaster, draftMasters, deleteCandidate,
  reviews, reviewNode, reviewingId, next
}: StageData & {
  models: ModelOption[];
  setModel: (id: string) => void;
  generateMasters: (masterIds: string[]) => void;
  updateMaster: (masterId: string, patch: Partial<AdMasterFrame>) => void;
  draftMasters: () => void;
  deleteCandidate: (masterId: string, node: CanvasNode) => void;
  reviews?: Record<string, ImageReviewReport>;
  reviewNode?: (node: CanvasNode, shotId?: string) => void;
  reviewingId?: string;
  next: () => void;
}) {
  const masters = ensureMasterFrames(ad);
  const lockedCount = masters.filter((m) => m.lockedNodeId && nodes.some((n) => n.id === m.lockedNodeId && assetKind(n) === 'image')).length;
  const busyMaster = (id: string) => nodes.some((n) => n.adRole === 'master-result' && n.adShotId === id && activeNode(n));
  const pendingIds = masters.filter((m) => !m.lockedNodeId && m.prompt.trim() && !busyMaster(m.id)).map((m) => m.id);

  return (
    <section className="ad-panel ad-stack">
      <div className="ad-row ad-wrap ad-between">
        <div>
          <h2>母版锁定（角色 · 产品 · 环境 · 风格）</h2>
          <small>
            已锁定 <strong>{lockedCount} / {masters.length}</strong> 套母版。锁定后，下一步批量生成分镜图会自动把母版作为优先参考图注入，保证演员与产品外观统一。
          </small>
        </div>
        <div className="ad-row ad-wrap">
          <select className="ad-input ad-fit" aria-label="母版生图模型" value={ad.imageModel} onChange={(e) => setModel(e.target.value)}>
            <ModelOptions models={models} kind="image" value={ad.imageModel} />
          </select>
          <button type="button" className="ad-button" disabled={!!busy} onClick={draftMasters}>
            <Sparkles size={14} />AI 生成 4 套母版词
          </button>
          <button type="button" className="ad-button" disabled={!!busy || !pendingIds.length} onClick={() => generateMasters(pendingIds)}>
            <Image size={15} />批量生成未锁定母版（{pendingIds.length}）
          </button>
          <button type="button" className="ad-button primary" onClick={next}>
            进入图片生成 <ChevronRight size={15} />
          </button>
        </div>
      </div>

      <div className="ad-two" style={{ gap: 14 }}>
        {masters.map((mf) => {
          const info = META[mf.id] || META.MASTER_STYLE;
          const Icon = info.icon;
          const generated = nodes.filter((n) => n.adRole === 'master-result' && n.adShotId === mf.id).reverse();
          const pickedMaster = mf.lockedNodeId ? nodes.find((n) => n.id === mf.lockedNodeId) : undefined;
          const candidates = pickedMaster && !generated.some((n) => n.id === pickedMaster.id) ? [pickedMaster, ...generated] : generated;
          const isLocked = Boolean(pickedMaster && assetKind(pickedMaster) === 'image');
          const isBusy = busyMaster(mf.id);
          const refCount = (mf.refs || []).filter((r) => r.kind === 'image').length;

          return (
            <article
              key={mf.id}
              className="ad-panel ad-stack"
              style={{
                padding: 14,
                borderColor: isLocked ? 'var(--ad-accent)' : undefined
              }}
            >
              <div className="ad-row ad-between ad-wrap">
                <div className="ad-row">
                  <Icon size={17} style={{ color: 'var(--ad-accent)' }} />
                  <strong>{mf.title}</strong>
                  <span className={'ad-tag ' + (isLocked ? 'good' : '')}>{isLocked ? '已锁定' : '待锁定'}</span>
                </div>
                <select
                  aria-label={mf.title + ' 注入范围'}
                  className="ad-input"
                  style={{ width: 'auto', minHeight: 30, padding: '3px 8px', fontSize: 11.5 }}
                  value={mf.injectMode || 'auto'}
                  onChange={(e) => updateMaster(mf.id, { injectMode: e.target.value as AdMasterFrame['injectMode'] })}
                >
                  <option value="auto">智能按镜头类型注入</option>
                  <option value="all">全部镜头强制注入</option>
                  <option value="off">暂不注入分镜</option>
                </select>
              </div>
              <small>{info.desc}</small>

              <textarea
                className="ad-input"
                rows={4}
                value={mf.prompt}
                onChange={(e) => updateMaster(mf.id, { prompt: e.target.value })}
                placeholder={`输入 ${mf.title} 的静态画面描述…`}
              />

              <div className="ad-stack" style={{ gap: 6 }}>
                <div className="ad-row ad-between ad-wrap">
                  <small>
                    母版参考图（生成时将提交 <strong>{refCount}</strong> 张，最多 4 张）
                  </small>
                  <div className="ad-row">
                    <button type="button" className="ad-button" onClick={() => pick('master-select', 'image', mf.id)}>
                      <Upload size={14} />上传/选定现成母版
                    </button>
                    <button
                      type="button"
                      className="ad-button primary"
                      disabled={!!busy || isBusy || !mf.prompt.trim()}
                      onClick={() => generateMasters([mf.id])}
                    >
                      <Plus size={14} />{generated.length ? '再出一张' : '生成母版'}
                    </button>
                  </div>
                </div>
                <ReferenceShelf
                  refs={mf.refs || []}
                  nodes={nodes}
                  only={['image']}
                  scope="母版参考"
                  onPreview={preview}
                  add={(k) => pick('master', k, mf.id)}
                  edit={(id, role) =>
                    updateMaster(mf.id, {
                      refs: (mf.refs || []).map((r) => (r.nodeId === id ? { ...r, role } : r))
                    })
                  }
                  remove={(id) =>
                    updateMaster(mf.id, {
                      refs: (mf.refs || []).filter((r) => r.nodeId !== id)
                    })
                  }
                />
              </div>

              {candidates.length > 0 ? (
                <div className="ad-candidates">
                  {candidates.map((node) => {
                    const rev = reviews?.[node.id];
                    return (
                      <div className="ad-candidate" data-selected={node.id === mf.lockedNodeId} key={node.id}>
                        {node.mediaUrl && <Preview node={node} onPreview={() => preview(node)} />}
                        {node.adRole === 'master-result' && <JobState node={node} jobs={jobs} />}
                        <div className="ad-row" style={{ marginTop: 6 }}>
                          {assetKind(node) === 'image' && (
                            <button
                              type="button"
                              className={'ad-button ad-flex ' + (node.id === mf.lockedNodeId ? 'selected' : '')}
                              onClick={() => updateMaster(mf.id, { lockedNodeId: node.id === mf.lockedNodeId ? '' : node.id })}
                            >
                              <Lock size={13} />{node.id === mf.lockedNodeId ? '已锁定为母版' : '锁定为母版'}
                            </button>
                          )}
                          {assetKind(node) === 'image' && reviewNode && (
                            <button
                              type="button"
                              className="ad-icon"
                              title="AI 只读独立审核"
                              disabled={!!reviewingId}
                              onClick={() => reviewNode(node)}
                            >
                              {reviewingId === node.id ? <LoaderCircle size={14} className="ad-spin" /> : <ShieldCheck size={14} />}
                            </button>
                          )}
                          {!activeNode(node) && (
                            <button
                              type="button"
                              className="ad-icon"
                              title={node.adRole === 'master-result' ? '删除此母版' : '取消锁定'}
                              onClick={() => deleteCandidate(mf.id, node)}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                        {rev && (
                          <div className="ad-doc" style={{ marginTop: 6, fontSize: 11.5 }}>
                            <div className="ad-row ad-between">
                              <span className={'ad-tag ' + (rev.status === 'PASS' ? 'good' : '')}>审核：{rev.status}</span>
                              <small>{rev.modelName}</small>
                            </div>
                            <p style={{ margin: '4px 0' }}>{rev.summary}</p>
                            {rev.minimalFix && <p className="ad-alert" style={{ margin: '4px 0' }}>建议修正：{rev.minimalFix}</p>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="ad-empty" style={{ padding: '14px 10px' }}>
                  点击「生成母版」或直接上传/选定一张已确认的参考母图并锁定。
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
