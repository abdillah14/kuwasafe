export interface GreetingProps {
  name: string;
  title?: string;
}

export default function Greeting({ name, title }: GreetingProps) {
  return <h1>Hello, {title ? `${title} ${name}` : name}!</h1>;
}
