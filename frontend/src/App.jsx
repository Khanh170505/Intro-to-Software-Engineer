import { ClipboardList, History, LayoutDashboard, Search, Users } from 'lucide-react'
import Portal from '../../shared/ui/Portal.jsx'
import Catalog from '../../shared/ui/Catalog.jsx'
import Requests from '../../shared/ui/Requests.jsx'
import Loans from '../../shared/ui/Loans.jsx'
import Availability from './Availability.jsx'
import Home from './Home.jsx'
import StudentLoanActions from './LoanActions.jsx'
import RequestActions from './RequestActions.jsx'
import Waitlist from './Waitlist.jsx'

const sections = [
  { id: 'home', label: 'Tổng quan', icon: LayoutDashboard, render: props => <Home {...props} /> },
  {
    id: 'catalog', label: 'Danh mục', icon: Search,
    render: ({ user, onExpired, goTo }) => <Catalog user={user} onExpired={onExpired}
      onRequests={target => goTo(target ?? 'requests')} Availability={Availability} />,
  },
  {
    id: 'requests', label: 'Đơn của tôi', icon: ClipboardList,
    render: ({ user, onExpired }) => <Requests user={user} onExpired={onExpired} endpoint="/requests" Actions={RequestActions} />,
  },
  { id: 'waitlist', label: 'Danh sách chờ', icon: Users, render: props => <Waitlist {...props} /> },
  {
    id: 'loans', label: 'Lịch sử mượn', icon: History,
    render: ({ user, onExpired }) => <Loans user={user} onExpired={onExpired} path="/loans/me" StudentActions={StudentLoanActions} />,
  },
]

export default function App() {
  return <Portal title="Thư viện đồ dùng học tập của CLB" roleLabel="Sinh viên" sections={sections}
    subtitle="Tìm bộ Arduino, tripod hay máy tính cầm tay, kiểm tra lịch và nhận đồ tại quầy chỉ trong vài bước." />
}
