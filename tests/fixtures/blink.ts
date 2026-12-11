export const blink = `module blink (input wire clk,            // 27 МГц
              output wire [5:0] led);
    reg [24:0] cnt   = 0;        // 2^25 > 13 500 000
    reg        state = 1'b0;
    always @(posedge clk) begin
        if (cnt == 13_500_000 - 1) begin
            cnt   <= 0;
            state <= ~state;     // раз в 0,5 с
        end else begin
            cnt <= cnt + 1'b1;
        end
    end
    assign led = {6{~state}};    // все шесть светодиодов
endmodule
`;
