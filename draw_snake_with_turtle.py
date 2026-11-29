import turtle

# Set up the screen
screen = turtle.Screen()
screen.title("Snake Drawing")
screen.bgcolor("white")
screen.setup(width=600, height=600)

# Create a turtle for drawing
pen = turtle.Turtle()
pen.speed(1)
pen.pensize(2)

# Draw the snake body (a simple zig-zag pattern)
def draw_snake():
    # Head
    pen.penup()
    pen.goto(-100, 0)
    pen.setheading(0)
    pen.pendown()
    pen.color("green")
    pen.begin_fill()
    pen.forward(20)
    pen.right(90)
    pen.forward(20)
    pen.right(90)
    pen.forward(20)
    pen.right(90)
    pen.forward(20)
    pen.end_fill()

    # Body segments (3 segments)
    pen.penup()
    pen.goto(-60, 0)
    pen.setheading(0)
    pen.pendown()
    pen.color("green")
    pen.begin_fill()
    for _ in range(4):
        pen.forward(20)
        pen.right(90)
    pen.end_fill()

    pen.penup()
    pen.goto(-20, 0)
    pen.setheading(0)
    pen.pendown()
    pen.color("green")
    pen.begin_fill()
    for _ in range(4):
        pen.forward(20)
        pen.right(90)
    pen.end_fill()

    # Body segments (3 segments)
    pen.penup()
    pen.goto(-60, 0)
    pen.setheading(0)
    pen.pendown()
    pen.color("green")
    pen.begin_fill()
    for _ in range(4):
        pen.forward(20)
        pen.right(90)
    pen.end_fill()

    pen.penup()
    pen.goto(-20, 0)
    pen.setheading(0)
    pen.pendown()
    pen.color("green")
    pen.begin_fill()
    for _ in range(4):
        pen.forward(20)
        pen.right(90)
    pen.end_fill()

# Draw the snake
draw_snake()

# Keep the window open
turtle.done()