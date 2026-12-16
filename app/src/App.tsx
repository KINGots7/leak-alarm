import { useEffect } from "react";
import { HashRouter, NavLink, Link, Route, Routes, useLocation } from "react-router-dom";
import { Siren } from "./components/ui";
import Home from "./pages/Home";
import Board from "./pages/Board";
import AlarmDetail from "./pages/AlarmDetail";
import Create from "./pages/Create";
import Claim from "./pages/Claim";
import Demo from "./pages/Demo";
import About from "./pages/About";

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export default function App() {
  return (
    <HashRouter>
      <ScrollTop />
      <div className="tape" aria-hidden />
      <header className="topbar">
        <Link to="/" className="brand">
          <Siren />
          <span>
            Leak<b>Alarm</b>
          </span>
        </Link>
        <nav>
          <NavLink to="/board">Board</NavLink>
          <NavLink to="/create">Create</NavLink>
          <NavLink to="/claim">Claim</NavLink>
          <NavLink to="/demo" className="nav-demo">
            Demo
          </NavLink>
          <NavLink to="/about">Security</NavLink>
        </nav>
      </header>
      <main className="container">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/board" element={<Board />} />
          <Route path="/alarm/:id" element={<AlarmDetail />} />
          <Route path="/create" element={<Create />} />
          <Route path="/claim" element={<Claim />} />
          <Route path="/claim/:id" element={<Claim />} />
          <Route path="/demo" element={<Demo />} />
          <Route path="/about" element={<About />} />
          <Route path="*" element={<div className="card"><h2>Not found</h2><Link to="/">Go home</Link></div>} />
        </Routes>
      </main>
      <footer className="footer">
        <span className="pulse" aria-hidden /> Testnet demo. Questions never leave your device.
      </footer>
    </HashRouter>
  );
}
