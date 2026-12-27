import {
  Bike,
  ChefHat,
  RadioTower,
  ShoppingBag,
  ArrowUpRight,
} from "lucide-react";
const portals = [
  ["customer", "Customer", "Order a meal and follow its journey.", ShoppingBag],
  ["restaurant", "Restaurant", "Accept paid tickets and manage prep.", ChefHat],
  ["rider", "Rider", "Find offers and complete deliveries.", Bike],
  ["admin", "Operations", "Monitor orders and rider availability.", RadioTower],
] as const;
export default function Home() {
  return (
    <main>
      <header>
        <strong>
          Tomato <em>Live</em>
        </strong>
        <span>New Delhi · Delivery network</span>
      </header>
      <div className="hero">
        <small>Dispatch & tracking</small>
        <h1>
          Every order.
          <br />
          <em>In motion.</em>
        </h1>
        <p>
          Choose a workspace to start. Open each role in a separate tab to
          follow the same order from kitchen to doorstep.
        </p>
      </div>
      <div className="grid">
        {portals.map(([path, name, description, Icon]) => (
          <a className="panel entry" href={"/" + path} key={path}>
            <ArrowUpRight style={{ float: "right" }} />
            <Icon size={32} />
            <h2>{name}</h2>
            <p>{description}</p>
          </a>
        ))}
      </div>
    </main>
  );
}
