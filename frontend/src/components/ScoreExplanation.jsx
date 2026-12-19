import { categoryNames as names, overallScore, scoreCategories } from '@/lib/scoring'

const roles = {
  frontend: 'Frontend',
  backend: 'Backend',
  fullstack: 'Fullstack',
  mobile: 'Mobile',
  devops: 'DevOps',
  data: 'Dữ liệu',
  tester: 'Kiểm thử',
  security: 'An toàn thông tin',
  unknown: 'Tổng quát',
  design: 'Thiết kế',
  management: 'Quản lý',
  marketing: 'Marketing',
}
const fmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })
const number = (n) => fmt.format(n)
const priorities = {
  required: 'Bắt buộc',
  preferred: 'Ưu tiên',
  mentioned: 'Được nhắc đến',
}

function RequirementEvidence({ rows }) {
  if (!rows.length) {
    return <p className="mt-2">Chưa nhận diện được yêu cầu kỹ năng cụ thể trong tin.</p>
  }
  const required = rows.filter((r) => r.priority === 'required')
  const pending = required.filter((r) => !['met', 'direct'].includes(r.status))
  const direct = rows.filter((r) => r.source).length
  return (
    <div className="mt-2 break-words leading-relaxed">
      <p>CV nhắc trực tiếp đến kỹ năng trong {direct}/{rows.length} yêu cầu.</p>
      {required.length > 0 && (
        <p>{pending.length
          ? `Cần xác minh thêm ${pending.length}/${required.length} yêu cầu bắt buộc.`
          : 'CV có thông tin đối chiếu cho tất cả yêu cầu bắt buộc đã nhận diện.'}</p>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer font-medium text-primary">Đối chiếu từng yêu cầu</summary>
        <ul className="mt-1 divide-y divide-slate-200">
          {rows.map((r) => (
            <li key={r.alternatives.join('|')} className="py-2">
              <span className="font-medium text-slate-900">{priorities[r.priority]}</span>
              <p>{r.explanation}</p>
            </li>
          ))}
        </ul>
        {rows.some((r) => r.minimumMonths && r.source === 'work' && r.months) && (
          <p className="text-slate-700">
            Thời gian làm việc có thể dài hơn thời gian thực sự dùng kỹ năng.
            Các khoảng trùng nhau chỉ tính một lần.
          </p>
        )}
      </details>
    </div>
  )
}

export default function ScoreExplanation({ result }) {
  const analysis = result.analysis ?? result
  const meta = result.scoringMetadata ?? analysis.scoringMetadata
  if (!meta?.weights) return null
  const model = analysis.confidence?.huggingFace
  const { role, hasJd, fit, localFit, categoryWeights, weights } = meta
  const independent = ['v3', 'v4', 'v4.1'].includes(result.scoringVersion ?? analysis.scoringVersion)
  const rows = scoreCategories(result)
  const missing = [
    ['error', 'unavailable'].includes(meta.semanticStatus) && 'phân tích ngữ nghĩa',
    ['error', 'unavailable'].includes(meta.nerStatus) && 'nhận diện kỹ năng',
  ].filter(Boolean)
  const signals = [
    ['Điểm cơ sở', meta.baseScore, weights.base],
    [
      hasJd ? 'Độ khớp ngữ nghĩa với công việc' : 'Ngữ nghĩa tổng quát',
      meta.semanticScore,
      weights.semantic,
    ],
    ['Độ khớp kỹ năng', meta.skillMatchScore, weights.skillMatch],
  ].filter(([, score, weight]) => Number.isFinite(score) && weight > 0)

  return (
    <section className="my-4 min-w-0 rounded-xl border border-border bg-white p-4 text-sm text-slate-800">
      <p className="font-semibold">
        {roles[role] ?? role} · {independent ? `Chất lượng CV ${overallScore(result)}/100` : hasJd ? 'Theo mô tả công việc' : 'Đánh giá tổng quát'}
      </p>
      {localFit && (
        <div className="my-3 border-y border-border py-3">
          <p className="font-medium text-slate-700">Mức độ phù hợp với công việc</p>
          <p className="mt-1 text-lg font-semibold leading-snug text-slate-950">
            {localFit.score}/100 · {localFit.labelVi}
          </p>
          <p className="mt-1 leading-relaxed text-slate-700">
            {localFit.method} đối chiếu CV với tin tuyển dụng. Điểm này độc lập với điểm chất lượng CV.
          </p>
          {localFit.requirements ? (
            <RequirementEvidence rows={localFit.requirements} />
          ) : localFit.skillCoverage !== null && (
            <p className="mt-2 break-words">
              Khớp {localFit.matchedSkills.length}/{localFit.matchedSkills.length + localFit.missingSkills.length} kỹ năng nhận diện được trong tin.
              {localFit.missingSkills.length > 0 && ` Chưa thấy ${localFit.missingSkills.join(', ')} trong CV.`}
            </p>
          )}
          <p className="mt-2 text-slate-700">
            Độ tương đồng TF-IDF {number(localFit.tfidf)} · BM25 chuẩn hóa {number(localFit.bm25)}
            {localFit.skillCoverage !== null && !localFit.requirements && ` · Khớp kỹ năng ${number(localFit.skillCoverage * 100)}%`}
          </p>
          {localFit.classWeights && (
            <details className="mt-2">
              <summary className="cursor-pointer font-medium text-primary">Cách tính điểm phù hợp</summary>
              {localFit.contextWeight != null && (
                <p className="mt-2 leading-relaxed">
                  {localFit.contextWeight === 0
                    ? 'Không có tin đủ tương tự trong tập học. Hồi quy logistic ước lượng mức phù hợp chung, sau đó phân biệt B và C.'
                    : localFit.contextWeight === 1
                      ? 'Tin có cùng biểu diễn từ vựng với một tin đã học. XGBoost chấm mức phù hợp của CV với tin này.'
                      : `Tin có nội dung gần với một tin đã học. XGBoost đóng góp ${number(100 * localFit.contextWeight)}% vào kết quả, phần còn lại do hồi quy logistic tính.`}
                </p>
              )}
              <p className="my-2 leading-relaxed">
                Nhãn có trọng số lớn nhất được chọn. Điểm phù hợp là trung bình có trọng số của ba
                mức dưới đây, làm tròn đến số nguyên.
              </p>
              <dl className="divide-y divide-slate-200 tabular-nums">
                {[
                  ['A', 'Không phù hợp', 0],
                  ['B', 'Có tiềm năng phù hợp', 50],
                  ['C', 'Phù hợp', 100],
                ].map(([key, label, value]) => (
                  <div key={key} className="flex flex-wrap justify-between gap-x-2 py-2">
                    <dt>{key} · {label}</dt>
                    <dd>{number(100 * localFit.classWeights[key])}% × {value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 leading-relaxed text-slate-700">
                Các trọng số đã qua hiệu chỉnh và chỉ dùng để chấm điểm. Không thể suy ra xác suất được tuyển từ các tỷ lệ này.
              </p>
            </details>
          )}
        </div>
      )}
      {hasJd && fit?.status === 'success' && (
        <div className="my-3 border-y border-border py-3">
          <p className="text-xs font-medium text-slate-600">Mức độ phù hợp với công việc</p>
          <p className="mt-1 text-lg font-semibold leading-snug text-slate-950">{fit.labelVi}</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Qwen2.5-1.5B · LoRA · bước {number(fit.checkpoint)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Dự đoán này độc lập với điểm CV trên thang 100.
            {fit.truncated && ' Mô hình đã rút gọn văn bản để vừa giới hạn đầu vào.'}
          </p>
        </div>
      )}
      {hasJd && ['error', 'unavailable'].includes(fit?.status) && (
        <p role="status" className="mt-2 text-sm text-amber-800">
          Chưa có dự đoán mức độ phù hợp từ Qwen. Bạn vẫn có thể xem điểm CV và nhận xét.
        </p>
      )}
      {result.reused && (
        <p className="mt-2 text-xs text-slate-600">
          CV và tiêu chí chấm chưa thay đổi. Hệ thống đã dùng lại kết quả đã lưu.
        </p>
      )}
      {missing.length > 0 && (
        <p role="status" className="mt-2 text-amber-800">
          Hệ thống tạm thời chưa thể {missing.join(' và ')}. Điểm chỉ dựa trên các tiêu chí đã đánh
          giá.
        </p>
      )}
      {meta.truncated && (
        <p className="mt-2 text-amber-800">
          Tài liệu dài vượt giới hạn. Mô hình đã phân tích các đoạn đại diện ở nhiều phần.
        </p>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer font-medium text-primary">
          {independent ? 'Cách tính điểm chất lượng CV' : 'Cách tính điểm'}
        </summary>
        {categoryWeights && rows.length > 0 && (
          <table className="mt-3 w-full text-right text-xs tabular-nums">
            <caption className="pb-2 text-left font-semibold">Điểm theo nghề</caption>
            <thead className="text-slate-600">
              <tr>
                <th className="text-left font-medium">Tiêu chí</th>
                <th>Điểm</th>
                <th>Trọng số</th>
                <th>Đóng góp</th>
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((row) => categoryWeights[row.key] > 0)
                .map(({ key, label, score }) => (
                  <tr key={key} className="border-b border-slate-100">
                    <th className="py-2 text-left font-medium">{names[key] || label}</th>
                    <td>{number(score)}</td>
                    <td>{number(categoryWeights[key])}%</td>
                    <td>{number((score * categoryWeights[key]) / 100)}</td>
                  </tr>
                ))}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={3} className="pt-2 text-left">
                  Tổng
                </th>
                <td className="pt-2">{number(meta.roleScore)}</td>
              </tr>
            </tfoot>
          </table>
        )}
        {!categoryWeights && (
          <p className="mt-3 text-xs text-slate-600">Kết quả dùng công thức tổng hợp v1.</p>
        )}
        {Number.isFinite(meta.knnScore) && (
          <p className="mt-3 text-xs leading-relaxed">
            Điểm cơ sở gồm 80% điểm theo nghề và 20% điểm ước lượng từ hồ sơ tương tự (
            {number(meta.knnScore)}/100).
          </p>
        )}
        {categoryWeights && !categoryWeights.keywords && !independent && (
          <p className="mt-2 text-xs text-slate-600">
            Chưa có đủ từ khóa công việc. Trọng số đã được chia lại cho các tiêu chí còn lại.
          </p>
        )}
        <p className="mb-1 mt-4 text-xs font-semibold">Các thành phần điểm cuối</p>
        {signals.map(([label, score, weight]) => (
          <div key={label} className="flex justify-between gap-2 py-1 text-xs">
            <span>{label}</span>
            <span className="shrink-0 tabular-nums">
              {number(score)} × {number(weight * 100)}% = {number(score * weight)}
            </span>
          </div>
        ))}
        <p className="mt-2 flex justify-between border-t border-slate-100 pt-2 text-xs font-semibold">
          <span>Điểm sau khi làm tròn</span>
          <span>{overallScore(result)}/100</span>
        </p>
        {model?.extractedSkills?.length > 0 && (
          <p className="mt-3 break-words text-xs leading-relaxed">
            Kỹ năng nhận diện được gồm {model.extractedSkills.join(', ')}.
          </p>
        )}
        {model?.missingSkills?.length > 0 && (
          <p className="mt-2 break-words text-xs leading-relaxed">
            Chưa tìm thấy {model.missingSkills.join(', ')}.
          </p>
        )}
      </details>
    </section>
  )
}
