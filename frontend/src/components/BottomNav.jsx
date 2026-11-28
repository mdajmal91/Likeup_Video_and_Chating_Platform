import { Clapperboard, PlusCircle, UserRound } from "lucide-react";
import { NavLink } from "react-router-dom";

const items = [
  { name: "Reels", path: "/reels", icon: Clapperboard, end: true },
  { name: "Create", path: "/create", icon: PlusCircle, end: true },
  { name: "Profile", path: "/profile", icon: UserRound, end: true },
];

function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label="Mobile navigation">
      {items.map(({ name, path, icon: Icon, end }) => (
        <NavLink
          key={name}
          to={path}
          end={end}
          className={({ isActive }) => `bottom-link${isActive ? " active" : ""}${name === "Create" ? " bottom-create-link" : ""}`}
          aria-label={name}
          title={name}
        >
          <span className="bottom-link-indicator" />
          <span className="bottom-link-icon-wrap"><Icon size={22} aria-hidden="true" /></span>
          <small>{name}</small>
        </NavLink>
      ))}
    </nav>
  );
}

export default BottomNav;
