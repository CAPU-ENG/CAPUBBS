interface Props {
  owner: string;
  voters: string[];
}

// CardCaption labels a revealed card by place number: the owner on the left,
// every voter on the right. Voters wrap onto extra lines that grow upward
// instead of being cut off.
export default function CardCaption({ owner, voters }: Props) {
  return (
    <span className="card-caption">
      <span className="owner">{owner}</span>
      {voters.length > 0 && (
        <span className="voters">
          {voters.map((v, i) => (
            <span className="voter" key={`${v}-${i}`}>{v}</span>
          ))}
        </span>
      )}
    </span>
  );
}
