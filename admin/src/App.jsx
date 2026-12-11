import { AlarmClock, BarChart3, ClipboardCheck, History, LayoutDashboard, PackageOpen, Scale, ScanLine, Send, Users, Warehouse, Wrench } from 'lucide-react'
import Portal from '../../shared/ui/Portal.jsx'
import Catalog from '../../shared/ui/Catalog.jsx'
import Requests from '../../shared/ui/Requests.jsx'
import Loans from '../../shared/ui/Loans.jsx'
import { api } from '../../shared/lib/api.js'
import Renewals from '../../shared/ui/Renewals.jsx'
import Home from './Home.jsx'
import { ModelForm, UnitForm } from './InventoryForms.jsx'
import { ModelTools, UnitTools } from './InventoryTools.jsx'
import Policy from '../../shared/ui/Policy.jsx'
import Repairs from './Repairs.jsx'
import Reports from './Reports.jsx'
import Operations from './Operations.jsx'
import RequestActions from './RequestActions.jsx'
import Qr, { QrBadge } from './Qr.jsx'
import Waitlist from '../../shared/ui/Waitlist.jsx'
import { FineActions, ReturnAction } from './LoanActions.jsx'

const inventory = {
  ModelForm,
  UnitForm,
  ModelTools,
  UnitTools,
  UnitExtra: QrBadge,
  addModel(body, csrfToken) {
    return api('/admin/items', { method: 'POST', body, csrfToken })
  },
  saveUnit(modelId, unitId, body, csrfToken) {
    const path = unitId ? '/admin/units/' + unitId : '/admin/items/' + modelId + '/units'
    return api(path, { method: unitId ? 'PATCH' : 'POST', body, csrfToken })
  },
}

const sections = [
  { id: 'home', group: 'Vận hành', label: 'Tổng quan', icon: LayoutDashboard, render: props => <Home {...props} /> },
  { id: 'qr', group: 'Vận hành', label: 'Quét QR', icon: ScanLine, render: props => <Qr {...props} /> },
  {
    id: 'requests', group: 'Vận hành', label: 'Duyệt yêu cầu', icon: ClipboardCheck,
    render: ({ user, onExpired }) => <Requests user={user} onExpired={onExpired}
      manager endpoint="/admin/requests" Actions={RequestActions} />,
  },
  {
    id: 'loans', group: 'Vận hành', label: 'Lượt mượn', icon: PackageOpen,
    render: ({ user, onExpired }) => <Loans user={user} onExpired={onExpired}
      manager path="/admin/reports/loans" FineActions={FineActions} ReturnAction={ReturnAction} />,
  },
  { id: 'renewals', group: 'Vận hành', label: 'Gia hạn', icon: AlarmClock, render: props => <Renewals {...props} manager /> },
  { id: 'waitlist', group: 'Vận hành', label: 'Danh sách chờ', icon: Users, render: props => <Waitlist {...props} manager /> },
  {
    id: 'catalog', group: 'Kho', label: 'Quản lý kho', icon: Warehouse,
    render: ({ user, onExpired }) => <Catalog user={user} onExpired={onExpired} inventory={inventory} />,
  },
  { id: 'repairs', group: 'Kho', label: 'Báo hỏng và sửa chữa', icon: Wrench, render: props => <Repairs {...props} /> },
  { id: 'reports', group: 'Quản trị', label: 'Thống kê', icon: BarChart3, render: props => <Reports {...props} /> },
  { id: 'audit', group: 'Quản trị', label: 'Nhật ký thao tác', icon: History, render: props => <Operations key="audit" {...props} /> },
  { id: 'outbox', group: 'Quản trị', label: 'Gửi thông báo', icon: Send, render: props => <Operations key="outbox" {...props} outbox /> },
  { id: 'policy', group: 'Quản trị', label: 'Quy định mượn', icon: Scale, render: props => <Policy {...props} manager /> },
]

export default function App() {
  return <Portal title="Quản lý kho đồ dùng học tập" roleLabel="Quản lý kho" sections={sections}
    subtitle="Duyệt lịch, giao trả tại quầy, theo dõi hạn trả, sửa chữa và danh sách chờ trong một bảng điều khiển." />
}
