import { Reading } from "@/components/BoardLoading";
import { Masthead } from "@/components/Shell";

/** While Books reads the agent's ledger: the tiles and the table as a skeleton. */
export default function BooksLoading() {
  return (
    <div className="wrap">
      <Masthead title="The agent’s books">Every fee the agent received and every refund it sent, each one a message on HCS</Masthead>
      <div className="tiles">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="tile">
            <span className="sk" style={{ width: 70, marginBottom: 14 }} />
            <span className="sk" style={{ width: 110, height: 28 }} />
          </div>
        ))}
      </div>
      <div className="table-wrap loading-board" aria-busy="true">
        <table className="board">
          <tbody>
            {Array.from({ length: 6 }, (_, i) => (
              <tr key={i}>
                <td className="l">
                  <span className="sk" style={{ width: 110 }} />
                </td>
                <td className="l">
                  <span className="sk" style={{ width: 80, height: 24 }} />
                </td>
                <td className="l wide-only">
                  <span className="sk" style={{ width: 120 }} />
                </td>
                <td>
                  <span className="sk" style={{ width: 90, marginLeft: "auto" }} />
                </td>
                <td>
                  <span className="sk" style={{ width: 70, marginLeft: "auto" }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Reading label="Reading the agent’s books" />
      </div>
    </div>
  );
}
