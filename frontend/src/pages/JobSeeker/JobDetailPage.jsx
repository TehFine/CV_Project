import useCvUploadPolicy from '@/hooks/useCvUploadPolicy'
import { useState, useEffect } from 'react'
import { useParams, Link, useLocation, useNavigate } from 'react-router-dom'
import { MapPin, DollarSign, Clock, BarChart2, Bookmark, Share2, CheckCircle2, Sparkles, ChevronRight, Eye, Users2, Send, FileText, Gift, Lightbulb, Loader2 } from 'lucide-react'
import Skeleton, { SkeletonCard } from '@/components/ui/Skeleton'
import { useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { jobService } from '@/services/jobService'

const LEVEL_BADGE = {
  Intern: { bg: '#F1F5F9', text: '#64748B', border: '#E2E8F0' },
  Junior: { bg: '#ECFDF5', text: '#059669', border: '#A7F3D0' },
  Middle: { bg: '#EEF2FF', text: '#1549B8', border: '#C7D2FE' },
  Senior: { bg: '#FFF7ED', text: '#C2410C', border: '#FED7AA' },
  'Lead/Manager': { bg: '#FDF4FF', text: '#7E22CE', border: '#E9D5FF' },
}

export default function JobDetailPage() {
  const { id } = useParams()
  return <JobDetail key={id} id={id} />
}

function JobDetail({ id }) {
  const navigate = useNavigate()
  const preferredCV = useLocation().state?.cvId
  const { isAuthenticated } = useAuth()
  const [job, setJob] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState(false)
  const [applied, setApplied] = useState(false)
  const [applying, setApplying] = useState(false)
  const [showApply, setShowApply] = useState(false)
  const [coverLetter, setCoverLetter] = useState('')
  const [cvFile, setCvFile] = useState(null)
  const policy = useCvUploadPolicy(cvFile, showApply && isAuthenticated)
  const [scoredCVs, setScoredCVs] = useState([])
  const [chosenCV, setChosenCV] = useState(null)
  const initialCV = scoredCVs.find(cv => cv._id === preferredCV) || scoredCVs[0]
  const selectedCV = cvFile ? '' : (chosenCV ?? initialCV?._id ?? '')
  const [related, setRelated] = useState([])

  useEffect(() => {
    let cancelled = false
    jobService.getJob(id).then(res => {
      if (cancelled) return
      setJob(res)
      // Fetch related jobs
      jobService.getJobs({ category: res.category, limit: 4 }).then(r => {
        if (!cancelled) setRelated((r.data || []).filter(j => j.id !== id && (j._id || j.id) !== id).slice(0, 3))
      })
    }).catch(() => navigate('/jobs')).finally(() => { if (!cancelled) setLoading(false) })

    // Check saved & applied status if authenticated
    if (isAuthenticated) {
      jobService.getSavedJobs().then(list => {
        if (cancelled) return
        const arr = Array.isArray(list) ? list : (list?.data || [])
        const isSaved = arr.some(j => {
          const jid = j._id || j.id
          return String(jid) === String(id)
        })
        setSaved(isSaved)
      }).catch(() => {})

      jobService.getAppliedJobs().then(list => {
        if (cancelled) return
        const arr = Array.isArray(list) ? list : (list?.data || [])
        const isApplied = arr.some(app => {
          const jid = app.jobId?._id || app.jobId?.id || app.jobId || app.job_id
          return String(jid) === String(id)
        })
        setApplied(isApplied)
      }).catch(() => {})

      // Check if user has a specific CV matched for this job to auto-attach
      import('@/services/cvService').then(({ cvService }) => {
        cvService.getScoreHistory().then(cvs => {
          if (cancelled) return
          const matches = cvs.filter(cv => String(cv.jobId?._id || cv.jobId) === String(id))
          setScoredCVs(matches)
        }).catch(() => {})
      })
    }

    return () => { cancelled = true }
  }, [id, isAuthenticated, navigate])

  const handleApply = async () => {
    if (!isAuthenticated) { navigate('/login', { state: { from: `/jobs/${id}` } }); return }
    if (!selectedCV && !cvFile) { alert('Vui lòng tải lên CV của bạn để ứng tuyển.'); return }
    
    setApplying(true)
    try {
      let data = { coverLetter, cvId: selectedCV }
      if (cvFile) {
        const formData = new FormData()
        formData.append('cv', cvFile)
        formData.append('coverLetter', coverLetter)
        data = formData
      }
      
      await jobService.applyJob(id, data)
      setApplied(true); setShowApply(false)
    } catch (err) { alert(err?.message || 'Lỗi khi ứng tuyển') }
    finally { setApplying(false) }
  }

  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!isAuthenticated) { navigate('/login', { state: { from: `/jobs/${id}` } }); return }
    try {
      setSaving(true)
      const res = await jobService.toggleSaveJob(String(job._id || job.id || id))
      // API returns { saved: true/false }
      const nowSaved = typeof res?.saved === 'boolean' ? res.saved : !saved
      setSaved(nowSaved)
    } catch (err) {
      alert(`Không thể lưu việc làm: ${err?.message || 'Lỗi không xác định'}`)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return (
    <div className="container-app py-8 grid lg:grid-cols-[1fr_300px] gap-6">
      <div className="space-y-4">
        <SkeletonCard lines={4} badge />
        <Skeleton variant="chart" />
      </div>
      <div className="space-y-4">
        <SkeletonCard lines={6} />
        <SkeletonCard lines={3} />
      </div>
    </div>
  )
  if (!job) return null

  const daysAgo = Math.floor((Date.now() - new Date(job.postedAt)) / 86400000)
  const levelStyle = LEVEL_BADGE[job.level] || LEVEL_BADGE.Middle

  return (
    <>
      {/* Breadcrumb */}
      <div className="bg-white border-b border-[#E2E8F0] sticky top-16 z-10 shadow-sm" style={{ top: 'var(--header-height)' }}>
        <div className="container-app py-2.5 flex gap-1.5 items-center text-xs text-[#94A3B8]">
          <Link to="/" className="hover:text-[#0F172A] transition-colors">Trang chủ</Link>
          <ChevronRight className="h-3 w-3" />
          <Link to="/jobs" className="hover:text-[#0F172A] transition-colors">Việc làm</Link>
          <ChevronRight className="h-3 w-3" />
          <span className="text-[#0F172A] font-medium truncate">{job.title}</span>
        </div>
      </div>

      <div className="min-h-screen bg-[#F8FAFC] pb-16">
        <div className="container-app pt-5 grid lg:grid-cols-[1fr_300px] gap-5">

          {/* ── Main content ────────────────────────────────────── */}
          <div className="space-y-4">

            {/* Job header card */}
            <div className="bg-white rounded-2xl border border-[#E2E8F0] p-6 overflow-hidden relative">
              {/* Featured ribbon */}
              {job.featured && (
                <div className="absolute top-0 left-0 right-0 h-1 bg-linear-to-r from-[#1549B8] to-[#7C3AED]" />
              )}
              <div className="flex gap-4 mb-5">
                <div className="w-16 h-16 rounded-2xl bg-[#EEF2FF] flex items-center justify-center font-black text-xl text-[#1549B8] shrink-0 shadow-sm">
                  {job.company.slice(0, 2).toUpperCase()}
                </div>
                <div className="flex-1">
                  <h1 className="text-xl font-black text-[#0F172A] mb-1">{job.title}</h1>
                  <p className="text-[#1549B8] font-semibold text-sm mb-3">{job.company}</p>
                  <div className="flex flex-wrap gap-2">
                    <span className="flex items-center gap-1 text-xs text-[#475569] bg-[#F1F5F9] px-2.5 py-1 rounded-lg">
                      <MapPin className="h-3 w-3 text-[#94A3B8]" />{job.location}
                    </span>
                    <span className="flex items-center gap-1 text-xs font-semibold text-[#059669] bg-[#ECFDF5] border border-[#A7F3D0] px-2.5 py-1 rounded-lg">
                      <DollarSign className="h-3 w-3" />{job.salary}
                    </span>
                    <span className="flex items-center gap-1 text-xs text-[#475569] bg-[#F1F5F9] px-2.5 py-1 rounded-lg">
                      <Clock className="h-3 w-3 text-[#94A3B8]" />{job.type}
                    </span>
                    <span className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border font-medium"
                      style={{ backgroundColor: levelStyle.bg, color: levelStyle.text, borderColor: levelStyle.border }}>
                      <BarChart2 className="h-3 w-3" />{job.level}
                    </span>
                  </div>
                </div>
              </div>

              {/* Tags */}
              <div className="flex flex-wrap gap-1.5 mb-4">
                {job.tags.map(t => (
                  <span key={t} className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#1549B8] border border-[#C7D2FE]">
                    {t}
                  </span>
                ))}
              </div>

              <Separator className="mb-4" />

              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-4 text-xs text-[#94A3B8]">
                  <span className="flex items-center gap-1"><Eye className="h-3.5 w-3.5" />{job.views} lượt xem</span>
                  <span className="flex items-center gap-1"><Users2 className="h-3.5 w-3.5" />{job.applied} ứng tuyển</span>
                  <span>{daysAgo === 0 ? 'Đăng hôm nay' : `${daysAgo} ngày trước`}</span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                  {applied ? (
                    <div className="flex items-center gap-1.5 px-4 py-2 bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl text-xs font-bold text-[#059669]">
                      <CheckCircle2 className="h-3.5 w-3.5" />Đã ứng tuyển thành công
                    </div>
                  ) : (
                    <Button
                      onClick={() => isAuthenticated ? setShowApply(true) : navigate('/login', { state: { from: `/jobs/${id}` } })}
                      className="bg-[#1549B8] hover:bg-[#1240A0] text-white font-bold gap-2 shadow-sm w-full sm:w-auto"
                    >
                      <Send className="h-4 w-4" />{isAuthenticated ? 'Ứng tuyển ngay' : 'Đăng nhập để ứng tuyển'}
                    </Button>
                  )}
                  <div className="flex gap-2 w-full sm:w-auto">
                    <Button variant="outline" size="icon" onClick={handleSave} disabled={saving}
                      className={`flex-1 sm:flex-none h-9 w-full sm:w-9 ${saved ? 'border-amber-300 bg-amber-50 text-amber-500' : 'border-[#E2E8F0] text-[#475569]'}`}>
                      <Bookmark className={`h-4 w-4 ${saved ? 'fill-current' : ''}`} />
                    </Button>
                    <Button variant="outline" size="icon" className="flex-1 sm:flex-none h-9 w-full sm:w-9 border-[#E2E8F0] text-[#475569]">
                      <Share2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            </div>

            {/* Description card */}
            <div className="bg-white rounded-2xl border border-[#E2E8F0] p-6 space-y-6">
              <div>
                <h2 className="font-bold text-[#0F172A] mb-3 flex items-center gap-2 text-base">                        <FileText className="h-5 w-5 text-primary" /> Mô tả công việc
                </h2>
                <p className="text-sm text-[#475569] leading-relaxed whitespace-pre-line">{job.description}</p>
              </div>

              <Separator />

              <div>
                <h2 className="font-bold text-[#0F172A] mb-3 flex items-center gap-2 text-base">                        <CheckCircle2 className="h-5 w-5 text-primary" /> Yêu cầu công việc
                </h2>
                <ul className="space-y-2.5">
                  {job.requirements.map((req, i) => (
                    <li key={i} className="flex gap-3 text-sm text-[#475569]">
                      <div className="w-5 h-5 rounded-full bg-[#EEF2FF] border border-[#C7D2FE] flex items-center justify-center shrink-0 mt-0.5">
                        <CheckCircle2 className="h-3 w-3 text-[#1549B8]" />
                      </div>
                      {req}
                    </li>
                  ))}
                </ul>
              </div>

              <Separator />

              <div>
                <h2 className="font-bold text-[#0F172A] mb-3 flex items-center gap-2 text-base">                        <Gift className="h-5 w-5 text-primary" /> Phúc lợi
                </h2>
                <div className="flex flex-wrap gap-2">
                  {job.benefits.map((b, i) => (
                    <span key={i} className="flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-lg bg-[#ECFDF5] text-[#059669] border border-[#A7F3D0]">
                      <Sparkles className="h-3 w-3" />{b}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Deadline */}
            <div className="flex items-center gap-2.5 p-4 bg-[#FFFBEB] border border-amber-200 rounded-xl">
              <Clock className="h-5 w-5 text-amber-600 shrink-0" />
              <p className="text-sm text-amber-800">
                <strong>Hạn nộp hồ sơ:</strong> {new Date(job.deadline).toLocaleDateString('vi-VN')}
              </p>
            </div>
          </div>

          {/* ── Sidebar ──────────────────────────────────────────── */}
          <div className="space-y-4 sticky self-start" style={{ top: 'calc(var(--header-height) + 64px)' }}>
            <div className="bg-white rounded-2xl border border-[#E2E8F0] p-5 top-20">
              <h3 className="font-bold text-sm text-[#0F172A] mb-4">Tổng quan công việc</h3>
              {[
                ['Cấp bậc', job.level],
                ['Ngành nghề', job.category],
                ['Hình thức', job.type],
                ['Lương', job.salary],
                ['Địa điểm', job.location],
                ['Hạn nộp', new Date(job.deadline).toLocaleDateString('vi-VN')],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between py-2 border-b border-[#F1F5F9] last:border-0 text-xs">
                  <span className="text-[#94A3B8]">{label}</span>
                  <span className="font-semibold text-[#0F172A] text-right max-w-[55%]">{value}</span>
                </div>
              ))}

              <Link to={`/cv-upload?jobId=${id}&jobTitle=${encodeURIComponent(job.title)}`}
                className="flex items-center gap-2.5 mt-4 p-3 bg-[#F5F3FF] border border-[#DDD6FE] rounded-xl hover:bg-[#EDE9FE] transition-colors no-underline group">
                <Sparkles className="h-4 w-4 text-[#7C3AED] shrink-0" />
                <div>
                  <p className="text-xs font-bold text-[#7C3AED]">Xem mức độ phù hợp</p>
                  <p className="text-[11px] text-[#A78BFA]">So sánh 1:1 CV với Job này</p>
                </div>
              </Link>
            </div>

            {related.length > 0 && (
              <div className="bg-white rounded-2xl border border-[#E2E8F0] p-5">
                <h3 className="font-bold text-sm text-[#0F172A] mb-3">Việc làm tương tự</h3>
                {related.map(rj => (
                  <Link key={rj.id} to={`/jobs/${rj.id}`}
                    className="block py-3 border-b border-[#F1F5F9] last:border-0 hover:text-[#1549B8] transition-colors no-underline">
                    <p className="font-semibold text-sm text-[#0F172A] hover:text-[#1549B8]">{rj.title}</p>
                    <p className="text-xs text-[#94A3B8] mt-0.5">{rj.company} · <span className="text-[#059669] font-medium">{rj.salary}</span></p>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Apply Dialog */}
      <Dialog open={showApply} onOpenChange={setShowApply}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Ứng tuyển vào</DialogTitle>
            <p className="text-sm text-[#1549B8] font-semibold">{job.title}</p>
            <p className="text-xs text-[#94A3B8]">{job.company}</p>
          </DialogHeader>
          <div className="p-3 bg-[#F5F3FF] border border-[#DDD6FE] rounded-xl text-xs text-[#7C3AED] flex items-center gap-1.5">
            <Lightbulb className="h-4 w-4 shrink-0" />
            <Link to={`/cv-upload?jobId=${id}&jobTitle=${encodeURIComponent(job.title)}`} className="font-bold hover:underline text-[#7C3AED]">Xem mức độ phù hợp với tin tuyển dụng</Link>
          </div>
          <div className="space-y-4">
            {scoredCVs.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="scored-cv">CV đã chấm cho vị trí này</Label>
                <select
                  id="scored-cv"
                  value={selectedCV}
                  onChange={event => { setChosenCV(event.target.value); setCvFile(null) }}
                  className="w-full rounded-lg border border-slate-300 bg-white p-2 text-sm"
                >
                  {scoredCVs.map(cv => (
                    <option key={cv._id} value={cv._id}>
                      {cv.fileName || cv.cvUrl || 'CV'} · {new Date(cv.createdAt).toLocaleString('vi-VN')}
                    </option>
                  ))}
                  <option value="">Tải lên CV khác</option>
                </select>
              </div>
            )}
            {!selectedCV && (
              <div className="space-y-1.5">
                <Label htmlFor="application-cv">Tải lên CV <span className="text-red-500">*</span></Label>
                <div className="border border-dashed border-[#CBD5E1] rounded-xl p-4 text-center hover:bg-[#F8FAFC] transition-colors">
                  <input id="application-cv" type="file" accept={policy.accept} onChange={e => setCvFile(e.target.files[0])} className="text-xs text-slate-500 w-full" />
                  {!cvFile && <p className="text-[11px] text-slate-600 mt-2">{policy.hint}</p>}
                  {policy.fileError && <p role="alert" className="mt-2 text-xs text-red-600">{policy.fileError}</p>}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-[#0F172A] font-bold">Thư giới thiệu (Tuỳ chọn)</Label>
              <Textarea rows={4} placeholder="Viết vài câu giới thiệu bản thân..." value={coverLetter} onChange={e => setCoverLetter(e.target.value)} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setShowApply(false)}>Hủy</Button>
            <Button onClick={handleApply} disabled={applying || !!policy.fileError || (!selectedCV && !cvFile)} className="bg-[#1549B8] hover:bg-[#1240A0] gap-2">
              {applying ? <><Loader2 className="h-4 w-4 animate-spin" /> Đang xử lý...</> : <><Send className="h-4 w-4" /> Xác nhận ứng tuyển</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}