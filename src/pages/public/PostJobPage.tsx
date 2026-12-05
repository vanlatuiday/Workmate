import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { AlertTriangle, Lock, X } from 'lucide-react'
import { gsap } from '@utils/gsap'
import { useReducedMotion } from '@hooks/useReducedMotion'
import { useCurtainNavigate } from '@components/motion/PageCurtain'
import { JOB_TYPES } from '@constants/index'
import { HOME_CATEGORIES, categoryByKey, categoryOf } from '@components/home/categories'
import { DAY_SHORT, SESSIONS } from '@pages/jobseeker/mockData'
import { checkJobText, createJob, DURATION_DAYS, updateJob, type JobReview, type DurationDays } from '@services/catalogService'
import { apiErrorMessage } from '@services/authService'
import { useCatalogStore } from '@context/catalogStore'
import { cn } from '@utils/cn'
import { FOCUS } from '@utils/focus'
import type { JobType } from '@/types'
import { CANDIDATES, MATCH_JOBS, useCandidates } from './match/data'
import { useCompanyStore } from '@context/companyStore'
import { scoreMatch } from './match/score'
import ShiftGrid from './post/ShiftGrid'
import CompletionRing from '@components/common/CompletionRing'
import PhotoPicker from '@components/common/PhotoPicker'
import type { Photo } from '@components/discover/types'
import PostPreview from './post/PostPreview'
import SectionIndex from './profile/SectionIndex'
import { Group, INPUT, chip } from './profile/ui'
import { BTN_ACCENT, BTN_SECONDARY, BTN_SM, CHIP, CHIP_OFF, CHIP_ON } from '@utils/ui'

const DISTRICTS = ['Hải Châu', 'Thanh Khê', 'Sơn Trà', 'Ngũ Hành Sơn', 'Liên Chiểu', 'Cẩm Lệ']
const SUGGESTED = [...new Set(CANDIDATES.flatMap((c) => c.criteria.skills))].sort((a, b) => a.localeCompare(b, 'vi'))
const PHOTOS = MATCH_JOBS.slice(0, 6).map((j) => j.photo)
const MATCH_MIN = 60
/** Chip bật lên thì "nảy" nhẹ; giảm chuyển động thì bỏ qua */
function pop(el: HTMLElement, reduced: boolean) {
  if (reduced) return
  gsap.fromTo(el, { scale: 0.94 }, { scale: 1, duration: 0.3, ease: 'back.out(3)', overwrite: 'auto' })
}

/** Tóm tắt ca: "T2 sáng+tối, T3 tối" */
function scheduleText(slots: string[]) {
  return DAY_SHORT.map((d, di) => {
    const ss = SESSIONS.filter((_, si) => slots.includes(`${di}-${si}`)).map((s) => s.toLowerCase())
    return ss.length ? `${d} ${ss.join('+')}` : ''
  }).filter(Boolean).join(', ')
}

/** /dang-tin — NTD soạn tin, xem trước và số ứng viên phù hợp theo thời gian thực (hệ thống tự lọc tin trước khi hiển thị). */
export default function PostJobPage() {
  const curtainTo = useCurtainNavigate()
  // Chế độ sửa: /dang-tin?sua=<id>, chỉ nhận tin đã đăng của công ty demo; id lạ hoặc tin có sẵn thì rơi về đăng tin mới
  const query = useSearchParams()[0]
  const editId = query.get('sua')
  // Bước 6/6 của form bắt đầu (/dang-tin?bat-dau=1): có dải hướng dẫn, đăng xong về trang tổng quan
  const onboarding = query.get('bat-dau') === '1'
  const [editing] = useState(() =>
    editId ? useCatalogStore.getState().jobs.find((j) => j.id === editId && j.companyId === useCompanyStore.getState().id) : undefined,
  )
  const [title, setTitle] = useState(editing?.title ?? '')
  // Nhóm công việc (bắt buộc): tin cũ chưa có `category` thì suy từ tên việc như máy chủ
  const [category, setCategory] = useState<string>(editing ? (categoryByKey(editing.category) ?? categoryOf(editing)).key : '')
  const [jobType, setJobType] = useState<JobType | ''>(editing?.jobType ?? '')
  const [district, setDistrict] = useState(editing?.district ?? DISTRICTS[0])
  const [headcount, setHeadcount] = useState(editing?.quantity ?? 1)
  const [minK, setMinK] = useState(editing?.salaryMinK ?? 28)
  const [maxK, setMaxK] = useState(editing?.salaryMaxK ?? 32)
  const [slots, setSlots] = useState<string[]>(editing?.slots ?? [])
  const [skills, setSkills] = useState<string[]>(editing?.skills ?? [])
  // Kỹ năng bắt buộc chỉ tính những cái còn được chọn
  const [requiredPick, setRequiredPick] = useState<string[]>(editing?.requiredSkills ?? [])
  const requiredSkills = skills.filter((s) => requiredPick.includes(s))
  const [requireAllSlots, setRequireAllSlots] = useState(editing?.requireAllSlots ?? false)
  const [custom, setCustom] = useState('')
  // Bán kính mặc định lấy từ Cấu hình hệ thống
  const [radius, setRadius] = useState(() => editing?.radiusKm ?? useCatalogStore.getState().config.defaultRadiusKm)
  // Sửa tin: mặc định giữ hạn cũ (0); chọn số ngày = gia hạn tính từ hôm nay
  const [duration, setDuration] = useState<DurationDays | 0>(editing ? 0 : 30)
  const [desc, setDesc] = useState(editing?.description ?? '')
  const [photo, setPhoto] = useState<Photo>(() => editing?.photo ?? PHOTOS[0])
  const [uploadBusy, setUploadBusy] = useState(false)
  const [posted, setPosted] = useState(false)
  // Cụm từ cấm tuyệt đối phát hiện được (khi soạn hoặc khi tin bị từ chối)
  const [banned, setBanned] = useState<string[]>([])
  // Tin đã tạo nhưng bị từ chối: gửi lại thì sửa chính tin này, không tạo bản trùng
  const [createdId, setCreatedId] = useState<string | null>(null)
  const checkSeq = useRef(0)
  const card = useRef<HTMLDivElement>(null)
  const timer = useRef<number>()
  const reduced = useReducedMotion()
  const submitBtn = useRef<HTMLButtonElement>(null)
  const wasReady = useRef<boolean | null>(null)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  // Dò cụm từ cấm sau ~700ms khi ngừng gõ; bỏ qua phản hồi cũ (so số thứ tự)
  useEffect(() => {
    const text = `${title}\n${desc}`.trim()
    const seq = ++checkSeq.current
    if (!text) { setBanned([]); return }
    const t = window.setTimeout(() => {
      checkJobText(`${title}\n${desc}`).then((r) => { if (seq === checkSeq.current) setBanned(r.banned) })
    }, 700)
    return () => window.clearTimeout(t)
  }, [title, desc])

  const salaryLabel = minK === maxK ? `${minK}.000đ/giờ` : `${minK}.000–${maxK}.000đ/giờ`
  const req = { skills, requiredSkills, requireAllSlots, slots, salaryMinK: minK, salaryMaxK: maxK, jobType: (jobType || 'part-time') as JobType }

  // Bỏ chọn một kỹ năng thì bỏ luôn dấu bắt buộc, để chọn lại không tự thành bắt buộc
  const removeSkill = (s: string) => {
    setSkills(skills.filter((x) => x !== s))
    setRequiredPick(requiredPick.filter((x) => x !== s))
  }

  const addSkill = (s: string) => {
    const v = s.trim()
    if (v && !skills.some((x) => x.toLowerCase() === v.toLowerCase())) setSkills([...skills, v])
  }

  const candidates = useCandidates()
  const companyName = useCompanyStore((s) => s.profile.name)
  // Chấm mọi ứng viên (bỏ trùng tên, bỏ người xa quá gấp đôi bán kính), đếm người từ 60%
  const { matched, total, top } = useMemo(() => {
    const seen = new Set<string>()
    const list = candidates.filter((c) => !seen.has(c.name) && seen.add(c.name) && c.distanceKm <= radius * 2).map((c) => ({
      name: c.name,
      score: scoreMatch(c.criteria, req, c.distanceKm).score,
    }))
    const ok = list.filter((x) => x.score >= MATCH_MIN).sort((a, b) => b.score - a.score)
    return { matched: ok.length, total: list.length, top: ok.slice(0, 3) }
  }, [candidates, skills, requiredPick, requireAllSlots, slots, minK, maxK, jobType, radius])

  // Mục bắt buộc còn thiếu: nhãn cho dòng trạng thái, gợi ý bấm để nhảy tới ô cần điền
  const todo = [
    !category && { key: 'category', text: 'nhóm công việc', label: 'Chọn nhóm công việc', target: 'pj-cat' },
    !title.trim() && { key: 'title', text: 'tên vị trí', label: 'Nhập tên vị trí', target: 'pj-title' },
    !jobType && { key: 'type', text: 'hình thức', label: 'Chọn hình thức làm việc', target: 'pj-type' },
    slots.length === 0 && { key: 'slots', text: 'ít nhất một ca', label: 'Chọn ít nhất một ca làm', target: 'pj-shift' },
    skills.length === 0 && { key: 'skills', text: 'ít nhất một kỹ năng', label: 'Chọn ít nhất một kỹ năng', target: 'pj-skill' },
  ].filter((x): x is { key: string; text: string; label: string; target: string } => !!x)
  const missing = todo.map((t) => t.text)
  const ready = todo.length === 0
  const filled = 5 - todo.length
  const percent = filled * 20
  // Mục lục: chấm đặc = phần đã xong (phần không bắt buộc luôn có sẵn giá trị mặc định)
  const sections = [
    { id: 'pj-chung', label: 'Thông tin chung', done: !!category && !!title.trim() && !!jobType },
    { id: 'pj-luong', label: 'Mức lương', done: true },
    { id: 'pj-ca', label: 'Ca làm', done: slots.length > 0 },
    { id: 'pj-kynang', label: 'Kỹ năng', done: skills.length > 0 },
    { id: 'pj-banh', label: 'Bán kính & thời hạn', done: true },
    { id: 'pj-mota', label: 'Mô tả ngắn', done: !!desc.trim() },
    { id: 'pj-anh', label: 'Ảnh minh họa', done: true },
  ]
  // Nhảy tới ô còn thiếu: cuộn vào giữa màn hình rồi focus (không cuộn lại lần nữa)
  const jump = (id: string) => {
    const el = document.getElementById(id)
    if (!el) return
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' })
    el.focus({ preventScroll: true })
  }

  // Vừa đủ 4 mục bắt buộc thì nút gửi nảy một lần (không nảy khi mở trang đã đủ sẵn)
  useEffect(() => {
    const was = wasReady.current
    wasReady.current = ready
    if (!ready || was !== false || reduced || !submitBtn.current) return
    const t = gsap.fromTo(submitBtn.current, { scale: 1 }, { keyframes: { scale: [1, 1.07, 1] }, duration: 0.5, ease: 'power2.out' })
    return () => { t.kill() }
  }, [ready, reduced])

  const submit = async () => {
    if (!ready || posted || uploadBusy) return
    setPosted(true)
    // Thẻ xem trước nhấc lên; dùng y/scale để không đụng tween x của con dấu
    if (!reduced && card.current) gsap.to(card.current, { y: -12, scale: 1.02, duration: 0.4, ease: 'power2.out', overwrite: false })
    // Gửi lên máy chủ (khoảng cách do máy chủ tính theo quận)
    const fields = {
      title: title.trim(), category, district, salaryLabel, shiftLabel: scheduleText(slots),
      skills, requiredSkills, requireAllSlots, slots, salaryMinK: minK, salaryMaxK: maxK, jobType: req.jobType, photo,
      description: desc.trim(), quantity: headcount, radiusKm: radius,
      ...(duration ? { durationDays: duration } : {}),
    }
    // Máy chủ từ chối (thiếu quyền, dữ liệu sai…) → báo lỗi, cho bấm lại
    const fail = (err: unknown) => {
      if (card.current) gsap.to(card.current, { y: 0, scale: 1, duration: reduced ? 0 : 0.3 })
      toast.error(apiErrorMessage(err, 'Chưa gửi được tin, vui lòng thử lại.'))
      setPosted(false)
    }
    // Sửa tin (hoặc gửi lại tin vừa bị từ chối): lưu đè; còn lại tạo mới
    const targetId = editing?.id ?? createdId
    let review: JobReview
    try {
      const res = targetId
        ? await updateJob(targetId, { ...fields, jobType: fields.jobType as JobType })
        : await createJob({ ...fields, jobType: fields.jobType as JobType })
      if (!targetId) setCreatedId(res.job.id)
      review = res.review
    } catch (err) {
      fail(err)
      return
    }
    if (review.decision === 'rejected') {
      // Ở lại trang để người dùng sửa rồi gửi lại
      setBanned(review.banned)
      if (card.current) gsap.to(card.current, { y: 0, scale: 1, duration: reduced ? 0 : 0.3 })
      toast.error(review.banned.length ? `Tin có cụm từ không được phép: ${review.banned.join(', ')}. Hãy sửa nội dung rồi đăng lại.` : 'Tin chưa đạt yêu cầu. Hãy sửa nội dung rồi đăng lại.')
      setPosted(false)
      return
    }
    toast.success(review.decision === 'approved' ? 'Tin đã được duyệt tự động và đang hiển thị' : 'Tin đã gửi, đang được kiểm tra trước khi hiển thị')
    timer.current = window.setTimeout(() => (editing ? curtainTo('/tuyen-dung/tin-dang', 'Tin tuyển dụng') : curtainTo('/tuyen-dung/match', 'Kết nối')), 600)
  }

  return (
    <div className="min-h-[calc(100svh-4.5rem)] overflow-x-clip text-page-fg">
      <form className="shell py-section-sm" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {/* Dải trạng thái đầu trang: tên trang, còn thiếu gì, và MỘT nút chính "Đăng tin" */}
        <div className="day-card flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-card border border-page-line bg-page-surface px-5 py-4">
          <div className="min-w-0">
            {onboarding && <p className="mb-1 text-xs text-page-muted">Bước 6/6 · Đăng tin đầu tiên</p>}
            <h1 className="font-display text-lg font-semibold text-page-fg">{editing ? 'Sửa tin tuyển dụng' : 'Đăng tin tuyển dụng'}</h1>
            <p role="status" className="mt-0.5 text-sm text-page-muted" aria-live="polite">
              {ready ? (editing ? 'Sẵn sàng lưu. Sau khi sửa, tin được hệ thống kiểm tra lại trước khi hiển thị.' : 'Sẵn sàng. Hệ thống sẽ tự kiểm tra tin trước khi hiển thị.') : `Còn thiếu: ${missing.join(', ')}.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onboarding && <button type="button" disabled={uploadBusy || posted} onClick={() => curtainTo('/tuyen-dung', 'Tổng quan')} className={cn(BTN_SECONDARY, BTN_SM)}>Bỏ qua, vào trang tổng quan</button>}
            <button type="submit" ref={submitBtn} disabled={!ready || posted || uploadBusy} className={cn(BTN_ACCENT, BTN_SM)}>
              {editing ? 'Lưu thay đổi' : 'Đăng tin'}
            </button>
          </div>
        </div>

        <div className="relative isolate mt-6 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,18rem)] xl:grid-cols-[10rem_minmax(0,1fr)_minmax(0,20rem)]">
          <SectionIndex sections={sections} reduced={reduced} label="Các phần của tin tuyển dụng" />
          <div className="min-w-0 space-y-5">
            <CompletionRing
              value={filled}
              max={5}
              label="Mức hoàn thiện tin tuyển dụng"
              center={`${percent}%`}
              rowText={`Tin hoàn thiện ${percent}%`}
              doneText="Tin đã đủ mục bắt buộc."
              suggestions={todo.map((t) => ({ key: t.key, label: t.label, onSelect: () => jump(t.target) }))}
            />
            <div className="min-w-0 space-y-5">
          <Group id="pj-chung" title="Thông tin chung">
            <div role="group" aria-label="Nhóm công việc *">
              <p className="mb-2 text-sm text-page-muted">Nhóm công việc *</p>
              <div className="flex flex-wrap gap-2">
                {HOME_CATEGORIES.map((c, i) => (
                  <button key={c.key} type="button" aria-pressed={category === c.key} onClick={(e) => { if (category !== c.key) pop(e.currentTarget, reduced); setCategory(c.key) }} id={i === 0 ? 'pj-cat' : undefined} className={chip(category === c.key)}>
                    <c.icon className="h-4 w-4" aria-hidden="true" />
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor="pj-title" className="mb-1 block text-sm text-page-muted">Tên vị trí *</label>
              <input id="pj-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`Ví dụ: ${categoryByKey(category)?.label ?? 'Pha chế'} ca tối`} className={INPUT} />
            </div>
            <div role="group" aria-label="Hình thức *">
              <p className="mb-2 text-sm text-page-muted">Hình thức *</p>
              <div className="flex flex-wrap gap-2">
                {JOB_TYPES.map((t) => (
                  <button key={t.value} type="button" aria-pressed={jobType === t.value} onClick={(e) => { if (jobType !== t.value) pop(e.currentTarget, reduced); setJobType(t.value) }} id={t.value === JOB_TYPES[0].value ? 'pj-type' : undefined} className={chip(jobType === t.value)}>
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="pj-district" className="mb-1 block text-sm text-page-muted">Khu vực</label>
                <select id="pj-district" value={district} onChange={(e) => setDistrict(e.target.value)} className={INPUT}>
                  {DISTRICTS.map((d) => <option key={d}>{d}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="pj-count" className="mb-1 block text-sm text-page-muted">Số lượng cần (1–20)</label>
                <input id="pj-count" type="number" min={1} max={20} value={headcount} onChange={(e) => setHeadcount(Math.min(20, Math.max(1, Number(e.target.value) || 1)))} className={`${INPUT} tnum`} />
              </div>
            </div>
              </Group>

              <Group id="pj-luong" title="Mức lương">
            <p className="tnum text-sm text-page-fg">{salaryLabel}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm text-page-muted">
                Từ {minK}.000đ
                <input type="range" min={15} max={80} value={minK} onChange={(e) => { const v = Number(e.target.value); setMinK(v); if (v > maxK) setMaxK(v) }} className={`mt-2 w-full accent-page-fg ${FOCUS}`} />
              </label>
              <label className="block text-sm text-page-muted">
                Đến {maxK}.000đ
                <input type="range" min={15} max={80} value={maxK} onChange={(e) => { const v = Number(e.target.value); setMaxK(v); if (v < minK) setMinK(v) }} className={`mt-2 w-full accent-page-fg ${FOCUS}`} />
              </label>
            </div>
              </Group>

              <Group id="pj-ca" title="Ca làm *">
            <p className="text-sm text-page-muted">Bấm hoặc kéo để tô nhiều ô. Ô đậm là ca cần người.</p>
            <ShiftGrid value={slots} onChange={setSlots} firstId="pj-shift" />
            <label className="flex items-start gap-2.5 text-sm text-page-fg">
              <input
                type="checkbox"
                checked={requireAllSlots}
                onChange={(e) => setRequireAllSlots(e.target.checked)}
                className={`mt-0.5 h-4 w-4 accent-page-fg ${FOCUS}`}
              />
              <span>
                Bắt buộc rảnh đủ mọi ca
                <span className="block text-page-muted">Ứng viên thiếu ca nào sẽ bị xếp ở mức chưa phù hợp.</span>
              </span>
            </label>
              </Group>

              <Group id="pj-kynang" title="Kỹ năng *">
            <div className="flex flex-wrap gap-2">
              {[...SUGGESTED, ...skills.filter((s) => !SUGGESTED.includes(s))].map((s) => {
                const on = skills.includes(s)
                return (
                  <button key={s} type="button" aria-pressed={on} onClick={(e) => { if (!on) pop(e.currentTarget, reduced); if (on) removeSkill(s); else setSkills([...skills, s]) }} className={chip(on)}>
                    {s}
                    {on && !SUGGESTED.includes(s) && <X className="ml-1.5 inline h-3.5 w-3.5" aria-label="Bỏ kỹ năng" />}
                  </button>
                )
              })}
            </div>
            {skills.length > 0 && (
              <div role="group" aria-labelledby="pj-required">
                <p id="pj-required" className="mb-2 text-sm text-page-muted">
                  Kỹ năng nào là bắt buộc? Bấm để đánh dấu: ứng viên thiếu sẽ bị xếp ở mức chưa phù hợp (tối đa 39%). Còn lại là ưu tiên, thiếu chỉ bị trừ điểm.
                </p>
                <div className="flex flex-wrap gap-2">
                  {skills.map((s) => {
                    const on = requiredSkills.includes(s)
                    return (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setRequiredPick(on ? requiredPick.filter((x) => x !== s) : [...requiredPick, s])}
                        className={cn(CHIP, 'min-h-11 py-1.5 text-xs', on ? CHIP_ON : cn(CHIP_OFF, 'border-dashed border-page-edge'))}
                      >
                        {on && <Lock className="h-3 w-3" aria-hidden="true" />}
                        {s}
                        <span className="sr-only">{on ? ' (bắt buộc)' : ' (ưu tiên)'}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
            <div>
              <label htmlFor="pj-skill" className="mb-1 block text-sm text-page-muted">Thêm kỹ năng khác (Enter để thêm)</label>
              <input
                id="pj-skill"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSkill(custom); setCustom('') } }}
                className={INPUT}
              />
            </div>
              </Group>

              <Group id="pj-banh" title="Bán kính & thời hạn">
            <label className="block text-sm text-page-muted">
              Ứng viên trong vòng <span className="tnum text-page-fg">{radius}</span> km
              <input type="range" min={1} max={15} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className={`mt-2 w-full accent-page-fg ${FOCUS}`} />
            </label>
            <div>
              <label htmlFor="pj-duration" className="mb-1 block text-sm text-page-muted">Nhận ứng viên trong</label>
              <select id="pj-duration" value={duration} onChange={(e) => setDuration(Number(e.target.value) as DurationDays | 0)} className={INPUT}>
                {editing && (
                  <option value={0}>
                    {editing.expiresAt ? `Giữ hạn hiện tại (${new Date(editing.expiresAt).toLocaleDateString('vi-VN')})` : 'Giữ nguyên (không hết hạn)'}
                  </option>
                )}
                {DURATION_DAYS.map((d) => <option key={d} value={d}>{d} ngày{editing ? ' kể từ hôm nay' : ''}</option>)}
              </select>
              <p className="mt-1 text-xs text-page-muted">Hết hạn thì tin tự đóng. Mở lại tin trong mục Tin tuyển dụng để gia hạn thêm 30 ngày.</p>
            </div>
              </Group>

              <Group id="pj-mota" title="Mô tả ngắn">
            <label htmlFor="pj-desc" className="sr-only">Mô tả ngắn</label>
            <textarea id="pj-desc" rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Tùy chọn: vài dòng về công việc, môi trường làm việc" className={INPUT} />
            <div aria-live="polite">
              {banned.length > 0 && (
                <p role="status" className="flex items-start gap-2 rounded-control bg-danger-soft px-3 py-2 text-sm text-danger">
                  <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
                  Tin có cụm từ không được phép: {banned.join(', ')}. Tin sẽ bị từ chối tự động, hãy sửa trước khi đăng.
                </p>
              )}
            </div>
              </Group>

              <Group id="pj-anh" title="Ảnh minh họa">
            <PhotoPicker value={photo} choices={PHOTOS} onChange={setPhoto} onBusyChange={setUploadBusy} disabled={posted} />
              </Group>

            </div>
          </div>
          <aside className="min-w-0 lg:sticky lg:top-24 lg:self-start" aria-label="Xem trước tin">
            <PostPreview
              ref={card}
              photo={photo}
              title={title.trim()}
              subtitle={`${companyName || 'Công ty của bạn'} · ${district} · ${salaryLabel}${headcount > 1 ? ` · cần ${headcount} người` : ''}`}
              shift={scheduleText(slots)}
              count={matched}
              total={total}
              top={top}
              posted={posted}
            />
          </aside>
        </div>
      </form>
    </div>
  )
}
