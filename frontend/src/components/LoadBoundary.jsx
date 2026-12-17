import { Component } from 'react'

export default class LoadBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="p-6 text-center">
        <p>Không thể tải nội dung. Hãy kiểm tra kết nối rồi thử lại.</p>
        <button
          className="mt-3 font-semibold text-primary underline"
          onClick={() => window.location.reload()}
        >
          Tải lại trang
        </button>
      </div>
    )
  }
}
