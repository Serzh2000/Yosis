// Пример 10. Синхронизатор из двух триггеров и фильтр дребезга кнопки.
// Сигнал от кнопки не связан с тактовым: он может прийти в любой момент, в том числе в «запретное
// окно» вокруг фронта такта. Первый триггер при этом может войти в метастабильное состояние,
// второй даёт ему почти целый такт на выход из метастабильности. Это снижает
// вероятность сбоя. Надёжность оценивают по среднему времени между сбоями (MTBF).
module sync2ff (
    input  clk,
    input  async_in,        // сигнал из другого тактового домена или с кнопки
    output sync_out         // сигнал после двух каскадов синхронизации с clk
);
    (* async_reg = "true" *) reg s1 = 1'b0;
    (* async_reg = "true" *) reg s2 = 1'b0;
    always @(posedge clk) begin
        s1 <= async_in;     // здесь возможна метастабильность
        s2 <= s1;           // риск метастабильности здесь ниже
    end
    assign sync_out = s2;
endmodule

// Фильтр дребезга: принимаем новое значение только если оно держится N тактов подряд
module debounce #(
    parameter integer N = 4
) (
    input  clk,
    input  in,
    output reg out = 1'b0
);
    wire s;
    sync2ff u_sync (.clk(clk), .async_in(in), .sync_out(s));

    localparam integer W = (N > 1) ? $clog2(N) : 1;
    reg [W-1:0] cnt = 0;
    always @(posedge clk) begin
        if (s == out) cnt <= 0;                   // ничего не меняется: счёт сброшен
        else if (cnt == N - 1) begin out <= s; cnt <= 0; end
        else cnt <= cnt + 1'b1;
    end
endmodule
