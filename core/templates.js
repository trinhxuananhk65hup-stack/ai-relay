// Mẫu quy trình dự án (học từ "recipes" của Goose và trợ lý dựng sẵn của AionUi): chọn khi tạo dự án
// để có sẵn các mốc, công việc và quy định — Điều phối viên đọc và làm theo.
export const TEMPLATES = {
  blank: { label: 'Trống', category: 'other', milestones: [], guidelines: '' },
  'video-short': {
    label: 'Video ngắn (TikTok / Reels / Shorts)',
    category: 'video',
    milestones: [
      ['Ý tưởng & kịch bản', ['Chọn chủ đề, đối tượng và góc tiếp cận', 'Viết kịch bản 30–60 giây (móc câu 3 giây đầu)', 'Chốt lời thoại và phụ đề']],
      ['Hình ảnh', ['Lập danh sách cảnh (shot list)', 'Tạo ảnh/clip minh hoạ cho từng cảnh', 'Làm thumbnail']],
      ['Âm thanh', ['Tạo giọng đọc', 'Chọn nhạc nền và hiệu ứng âm thanh']],
      ['Dựng', ['Dựng bản nháp theo kịch bản', 'Thêm phụ đề, chỉnh màu, hiệu ứng', 'Xuất bản cuối 9:16']],
      ['Xuất bản', ['Viết tiêu đề, mô tả, hashtag', 'Đăng và theo dõi số liệu 48 giờ đầu']],
    ],
    guidelines: '- Khung hình dọc 9:16, độ dài 30–60 giây\n- 3 giây đầu phải có móc câu\n- Phụ đề lớn, dễ đọc trên điện thoại\n- Ảnh/video do công cụ tạo lưu ở nuaxospt-assets/, đặt tên theo số cảnh',
  },
  'video-youtube': {
    label: 'Video YouTube dài',
    category: 'video',
    milestones: [
      ['Nghiên cứu', ['Nghiên cứu chủ đề và đối thủ', 'Chốt tiêu đề và ý chính']],
      ['Kịch bản', ['Dàn ý chi tiết', 'Viết kịch bản đầy đủ', 'Soát lỗi và căn thời lượng']],
      ['Tư liệu', ['Danh sách B-roll và hình minh hoạ', 'Tạo ảnh/clip minh hoạ', 'Thu/tạo giọng đọc']],
      ['Dựng', ['Dựng bản thô', 'Chỉnh màu, âm thanh, phụ đề', 'Xuất bản 16:9']],
      ['Xuất bản', ['Thumbnail (2–3 phương án)', 'Mô tả, chương (chapters), thẻ', 'Đăng, ghim bình luận']],
    ],
    guidelines: '- Khung hình 16:9\n- Có chương (chapters) trong mô tả\n- Thumbnail chữ to, tối đa 4 chữ',
  },
  'image-design': {
    label: 'Thiết kế ảnh / thumbnail / banner',
    category: 'other',
    milestones: [
      ['Brief', ['Chốt mục đích, kích thước, nội dung chữ', 'Tìm ảnh tham khảo (moodboard)']],
      ['Tạo ảnh', ['Tạo ảnh nền (2–4 phương án)', 'Chọn phương án tốt nhất']],
      ['Hoàn thiện', ['Ghép chữ, logo', 'Xuất các kích thước cần dùng']],
    ],
    guidelines: '- Ghi rõ kích thước (ví dụ 1280x720, 1080x1920)\n- Giữ đúng màu thương hiệu trong ghi chú chung',
  },
  'app-web': {
    label: 'Ứng dụng / website',
    category: 'code',
    milestones: [
      ['Yêu cầu', ['Viết mô tả yêu cầu (PRD) ngắn', 'Chia thành các tính năng nhỏ']],
      ['Thiết kế', ['Chọn công nghệ và cấu trúc thư mục', 'Phác giao diện chính']],
      ['Xây dựng', ['Dựng khung dự án', 'Làm từng tính năng', 'Viết kiểm thử tự động']],
      ['Kiểm thử', ['Chạy thử toàn bộ luồng chính', 'Sửa lỗi']],
      ['Phát hành', ['Đóng gói / triển khai', 'Viết hướng dẫn sử dụng']],
    ],
    guidelines: '- Mỗi thay đổi phải chạy kiểm thử trước khi báo xong\n- Commit nhỏ, thông điệp rõ ràng\n- Không commit bí mật (.env, API key)',
  },
  marketing: {
    label: 'Chiến dịch nội dung / marketing',
    category: 'other',
    milestones: [
      ['Chiến lược', ['Xác định mục tiêu và khách hàng', 'Thông điệp chính']],
      ['Nội dung', ['Lịch nội dung 2 tuần', 'Viết bài đăng', 'Tạo hình ảnh/video kèm theo']],
      ['Triển khai', ['Đăng theo lịch', 'Theo dõi và tổng hợp số liệu']],
    ],
    guidelines: '- Giọng văn theo ghi chú chung của thương hiệu',
  },
};

export function listTemplates() {
  return Object.entries(TEMPLATES).map(([id, t]) => ({ id, label: t.label, category: t.category, milestones: t.milestones.map(([m, ts]) => ({ title: m, count: ts.length })) }));
}

/** Áp mẫu cho dự án: thêm mốc + công việc, ghi quy định vào PROJECT.md. */
export async function applyTemplate(projectId, templateId) {
  const t = TEMPLATES[templateId];
  if (!t || templateId === 'blank') return null;
  const { addMilestone, addTask } = await import('./tasks.js');
  const store = await import('./store.js');
  const fs = await import('node:fs');
  for (const [ms, list] of t.milestones) {
    addMilestone(projectId, ms);
    for (const x of list) addTask(projectId, x, { milestone: ms }, 'Mẫu quy trình');
  }
  if (t.guidelines) fs.appendFileSync(store.projectPaths(projectId).project, `\n## Quy trình mẫu: ${t.label}\n\n${t.guidelines}\n`);
  const p = store.getProject(projectId);
  if (p.category === 'other' && t.category !== 'other') store.updateProject(projectId, { category: t.category });
  store.appendLog(projectId, `Áp mẫu quy trình "${t.label}"`, 'NuaXospt');
  return t.label;
}
